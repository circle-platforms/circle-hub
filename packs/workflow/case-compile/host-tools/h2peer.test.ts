import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import http2 from 'node:http2';
import net, { type AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { HOST_TOOLS } from '../functions/host-tools.ts';

const TOOL = fileURLToPath(new URL('./h2peer.py', import.meta.url));
const skip = spawnSync('python3', ['-c', 'import sys; sys.exit(sys.version_info < (3, 6))']).status === 0 ? false : 'python3 3.6 or later is not here';

const run = (...args: string[]): Promise<string> => new Promise((done) => {
  const child = spawn('python3', [TOOL, 'request', '127.0.0.1', ...args]); let out = '';
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; }); child.on('close', () => done(out));
});
/** The answering side on a free port: its port, and its whole output once it has ended. */
async function serve(t: TestContext, ...args: string[]): Promise<{ port: string; end: () => Promise<string>; now: () => string }> {
  const child: ChildProcess = spawn('python3', [TOOL, 'serve', '0', '--listen', '127.0.0.1', ...args]); let out = '';
  t.after(() => { child.kill('SIGKILL'); });
  const port = await new Promise<string>((done, fail) => {
    child.stdout!.on('data', (d) => { out += d; const m = /READY PORT=(\d+)/.exec(out); if (m) done(m[1]!); }); child.stderr!.on('data', (d) => { out += d; }); child.on('close', () => fail(new Error(out)));
  });
  return { port, now: () => out, end: () => new Promise((done) => { child.removeAllListeners('close'); child.on('close', () => done(out)); child.kill('SIGTERM'); }) };
}
const has = (out: string, ...lines: string[]): void => { for (const line of lines) assert.ok(out.split('\n').some((l) => l.startsWith(line)), `${line} is not in:\n${out.slice(-2500)}`); };

test('the packed copy is the script', () => assert.ok(gunzipSync(Buffer.from(HOST_TOOLS.h2peer!, 'base64')).equals(readFileSync(TOOL))));

test('requests to another implementation: its settings, a large header block, bodies under flow control, trailers and streams it refuses', { skip }, async (t) => {
  const server = http2.createServer({ settings: { maxConcurrentStreams: 100, headerTableSize: 16384, initialWindowSize: 16384 } });
  server.on('stream', (stream, headers) => {
    let size = 0; stream.on('error', () => {}); stream.on('data', (d) => { size += d.length; });
    stream.on('end', () => { if (stream.destroyed) return; stream.respond({ ':status': 200, 'x-got': String(size), 'x-pads': String(Object.keys(headers).filter((k) => k.startsWith('x-pad')).length), 'x-odd': '~{}|^"ZQ' }, { waitForTrailers: true }); stream.on('wantTrailers', () => stream.sendTrailers({ 'grpc-status': '0' })); stream.end('hello'); });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done)); t.after(() => server.close());
  const port = String((server.address() as AddressInfo).port);
  const bodies = await run(port, '--streams', '3', '--body', '40000', '--pad', '15360', '--wait', '20');
  has(bodies, 'C1 RX SETTINGS HEADER_TABLE_SIZE=16384', 'C1 RX SETTINGS INITIAL_WINDOW_SIZE=16384', 'C1 S1 RX HEADER x-got: 40000', 'C1 S1 RX HEADER x-pads: 15', 'C1 S1 RX HEADER x-odd: ~{}|^"ZQ', 'C1 S5 RX TRAILER grpc-status: 0',
    'SUM RESPONSES=3;', 'SUM COMPLETED=3;', 'SUM TRAILERS=3;', 'SUM STREAMS_WITH_WINDOW_UPDATE=3;', 'SUM RESET=0;', 'SUM END');
  const open = await run(port, '--streams', '110', '--open', '--wait', '2', '--show', '0');
  has(open, 'SUM STREAMS=110;', 'SUM RESET_REFUSED_STREAM=10;', 'SUM NO_ANSWER=100;');
});

test('answers to another implementation: its own settings, a large answer, trailers, and HTTP/1.1 on the same port', { skip }, async (t) => {
  const { port, end } = await serve(t, '--settings', 'HEADER_TABLE_SIZE=8192,INITIAL_WINDOW_SIZE=20000', '--body', '70000', '--pad', '12000', '--trailer', 'grpc-status=0');
  const client = http2.connect(`http://127.0.0.1:${port}`); t.after(() => client.destroy());
  const settings = new Promise<http2.Settings>((done) => client.once('remoteSettings', done));
  const answers = await Promise.all([0, 1].map((n) => new Promise<[unknown, number, unknown]>((done, fail) => {
    const request = client.request({ ':method': 'POST', ':path': `/x${n}` }); let status: unknown, size = 0, trailers: unknown;
    request.on('response', (h) => { status = h[':status']; }); request.on('trailers', (h) => { trailers = h['grpc-status']; }); request.on('data', (d) => { size += d.length; }); request.on('error', fail); request.on('close', () => done([status, size, trailers])); request.end('z'.repeat(40000));
  })));
  assert.deepEqual(answers, [[200, 70000, '0'], [200, 70000, '0']]);
  const said = await settings; assert.deepEqual([said.headerTableSize, said.initialWindowSize], [8192, 20000]);
  const plain = await fetch(`http://127.0.0.1:${port}/one`); assert.deepEqual([plain.status, (await plain.arrayBuffer()).byteLength], [200, 70000]);
  has(await end(), 'P1 S1 RX HEADERS METHOD=POST PATH=/x0', 'SUM H2_REQUESTS=2;', 'SUM H1_REQUESTS=1;', 'SUM REQUESTS_COMPLETE=2;', 'SUM PEAK_STREAMS=2;', 'SUM DATA_BYTES=80000;');
});

test('header tables below the default, on either side: the size is said before it is used, and the other end is read with the size it still goes by', { skip }, async (t) => {
  const { port, end } = await serve(t, '--settings', 'HEADER_TABLE_SIZE=100', '--body', '5', '--pad', '2000');
  for (const headerTableSize of [0, 1000, 4095]) {
    const client = http2.connect(`http://127.0.0.1:${port}`, { settings: { headerTableSize } }); t.after(() => client.destroy());
    const long = Object.fromEntries([1, 2, 3].map((n) => [`x-long-${n}`, String(n).repeat(90)]));
    const answers = await Promise.all([0, 1, 2, 3].map(() => new Promise((done, fail) => {
      const request = client.request({ ':path': '/', ...long }); let status: unknown;
      request.on('response', (h) => { status = h[':status']; }); request.on('error', fail); request.on('close', () => done(status)); request.resume(); request.end();
    })));
    assert.deepEqual(answers, [200, 200, 200, 200], `the other end takes a table of ${headerTableSize}`); client.close();
  }
  const out = await end(); has(out, 'SUM REQUESTS=12;'); assert.doesNotMatch(out, /UNREADABLE/);
});

test('the SUM block counts what is not shown, as soon as it is quiet again', { skip }, async (t) => {
  const { port, end, now } = await serve(t), last = (): string | undefined => now().match(/SUM REQUESTS=\d+;/g)?.at(-1);
  const client = run(port, '--streams', '5', '--repeat', '2', '--repeat-interval', '2', '--hold', '4');
  const until = Date.now() + 15_000; while (last() !== 'SUM REQUESTS=10;' && Date.now() < until) await new Promise((next) => setTimeout(next, 100));
  assert.equal(last(), 'SUM REQUESTS=10;'); assert.doesNotMatch(now(), /P1 CLOSED/); has(await client, 'SUM COMPLETED=10;'); await end();
});

test('whatever the other end does, the summary is written: a cut frame, a wrong length, a reset with a reason, a close before a part is due, no such address', { skip }, async (t) => {
  const { port, end } = await serve(t, '--body', '5'), frame = (type: number, flags: number, stream: number, load = Buffer.alloc(0)): Buffer => { const head = Buffer.alloc(9); head.writeUIntBE(load.length, 0, 3); head[3] = type; head[4] = flags; head.writeUInt32BE(stream, 5); return Buffer.concat([head, load]); };
  const send = (...parts: Array<Buffer | string>): Promise<string> => new Promise((done) => { const c = net.connect(Number(port), '127.0.0.1', () => { for (const part of parts) c.write(part); }); let got = ''; c.on('data', (d) => { got += d.toString('latin1'); }); c.on('error', () => {}); c.on('close', () => done(got)); });
  const PREFACE = 'PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n';
  await send(PREFACE, frame(4, 0, 0), frame(1, 12, 1)); await send(PREFACE, frame(4, 0, 0), frame(7, 0, 0, Buffer.alloc(2)));
  assert.match(await send('POST / HTTP/1.1\r\nContent-Length: abc\r\n\r\n'), /^HTTP\/1\.1 400 /);
  assert.match(await send('POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n-5\r\n'), /^HTTP\/1\.1 400 /);
  assert.match(await send('GET / HTTP/1.1\r\nConnection: close\r\n\r\n'), /^HTTP\/1\.1 200 [^]*bbbbb$/);
  assert.doesNotMatch(await send('HEAD / HTTP/1.0\r\n\r\n'), /bbbbb/);
  // More than was asked for is still under way when the answer is out: a close over unread bytes would reset the connection and could take the answer with it.
  const reset = await new Promise<unknown>((done) => { let got = ''; const c = net.connect(Number(port), '127.0.0.1', () => { c.write('GET / HTTP/1.1\r\nConnection: close\r\n\r\n'); setTimeout(() => c.write('x'.repeat(200_000)), 150); }); c.on('data', (d) => { got += d.toString('latin1'); }); c.on('end', () => setTimeout(() => c.end(), 400)); c.on('error', done); c.on('close', () => done(got.endsWith('bbbbb'))); c.pause(); setTimeout(() => c.resume(), 600); });
  assert.equal(reset, true);
  has(await end(), 'SUM UNREADABLE_INPUT=4;', 'SUM REQUESTS=3;', 'SUM CLOSED_BY_PEER=0;', 'SUM END');
  const peer = async (answer: (c: net.Socket) => void, ...args: string[]): Promise<string> => { const l = net.createServer((c) => { c.on('error', () => {}); c.once('data', () => answer(c)); }); await new Promise<void>((up) => l.listen(0, '127.0.0.1', up)); t.after(() => l.close()); return run(String((l.address() as AddressInfo).port), ...args); };
  has(await peer((c) => { c.write(Buffer.concat([frame(4, 0, 0), frame(7, 0, 0, Buffer.from([0, 0, 0, 0, 0, 0, 0, 11]))]), () => c.resetAndDestroy()); }, '--wait', '5'), 'C1 RX GOAWAY LAST=0 CODE=11 ENHANCE_YOUR_CALM', 'SUM NO_ANSWER=1;', 'SUM CLOSED_BY_PEER=1;', 'SUM END');
  has(await peer((c) => { c.write(Buffer.concat([frame(4, 0, 0, Buffer.from([0, 4, 0, 0, 0, 10])), frame(3, 0, 1, Buffer.from([0, 0, 0, 8]))])); setTimeout(() => c.destroy(), 200); }, '--body', '3000', '--chunks', '3', '--chunk-interval', '0.4', '--trailer', 'x-end=1', '--hold', '1.5', '--wait', '5'), 'SUM RESET_CANCEL=1;', 'SUM END');
  has(await run(port, '--bind', '192.0.2.1', '--wait', '2'), 'C1 CONNECT FAILED EADDRNOTAVAIL', 'SUM CONNECTED=0;', 'SUM CONNECT_FAILED=1;', 'SUM END');
});

test('a connection that carries many requests stays quick, and an IPv6 address is written as an authority', { skip }, async (t) => {
  const { port, end } = await serve(t, '--body', '5', '--show', '0'), client = http2.connect(`http://127.0.0.1:${port}`); t.after(() => client.destroy());
  let left = 12_000; const began = Date.now();
  await Promise.all(Array.from({ length: 50 }, async () => { while (left-- > 0) await new Promise<void>((done, fail) => { const r = client.request({ ':path': '/' }); r.on('error', fail); r.on('close', () => done()); r.resume(); r.end(); }); }));
  assert.ok(Date.now() - began < 25_000, `${Date.now() - began} ms`); client.close(); has(await end(), 'SUM REQUESTS=12000;');
  const six = spawnSync('python3', [TOOL, 'request', '::1', '9', '--wait', '1'], { encoding: 'utf8' }); assert.match(six.stdout, /C1 CONNECT FAILED [^]*SUM END/);
});

test('both sides together: held streams, trailers without an end, data after trailers, an echo and many connections', { skip }, async (t) => {
  const slow = await serve(t, '--delay', '1');
  has(await run(slow.port, '--streams', '30', '--wait', '20', '--show', '0'), 'SUM COMPLETED=30;');
  has(await run(slow.port, '--connections', '400', '--wait', '20'), 'SUM CONNECTED=400;', 'SUM COMPLETED=400;');
  has(await slow.end(), 'SUM PEAK_STREAMS=30;', 'SUM CONNECTIONS=401;', 'SUM REQUESTS=430;');
  const odd = await serve(t, '--grpc-message', 'one', '--trailer', 'grpc-status=0', '--trailers-open', '--data-after-trailers', '10');
  has(await run(odd.port, '--wait', '3'), 'C1 S1 RX TRAILERS END_STREAM=0', 'C1 S1 RX DATA BYTES=10');
  has(await odd.end(), 'P1 S1 TX TRAILERS FIELDS=1');
  const echo = await serve(t, '--echo', '--trailer', 'grpc-status=0');
  const talk = await run(echo.port, '--grpc-message', 'aa', '--grpc-message', 'bbb', '--chunk-interval', '0.2', '--trailer', 'x-end=1', '--wait', '10');
  has(talk, 'C1 S1 RX DATA BYTES=7 TOTAL=7', 'C1 S1 RX DATA BYTES=8 TOTAL=15', 'C1 S1 RX TRAILER grpc-status: 0', 'SUM COMPLETED=1;');
  has(await echo.end(), 'P1 S1 RX TRAILER x-end: 1');
});
