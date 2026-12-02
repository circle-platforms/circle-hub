// How the Hub reaches a verification program a member installed, before it is registered (program-reach.ts): the certificate its listener
// presents is read without being trusted, and the one authenticated call trusts the certificate it is given and no other, so that the
// key reaches nothing but the program whose certificate the installation reported. Loopback HTTPS listeners with self-signed
// certificates made for the test; no real host, no real key.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { X509Certificate, createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer as createPlainServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import { createServer as createRawServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { programReach } from './program-reach.ts';

interface Material {
  /** PEM of the certificate, as the Hub stores it for a program. */
  cert: string;
  key: string;
  /** The certificate as DER, as a listener presents it. */
  der: Buffer;
}

/** A self-signed certificate (EC P-256) naming the given subject alternative names, as the openssl command line makes it. */
async function certificate(t: TestContext, altNames: string, constraints = 'basicConstraints=critical,CA:TRUE'): Promise<Material> {
  const dir = await mkdtemp(join(tmpdir(), 'program-reach-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'cert.conf'), `[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=synthetic\n[ext]\nsubjectAltName=${altNames}\n${constraints}\n`);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '1', '-config', join(dir, 'cert.conf'), '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' });
  const cert = await readFile(join(dir, 'cert.pem'), 'utf8');
  return { cert, key: await readFile(join(dir, 'key.pem'), 'utf8'), der: new X509Certificate(cert).raw };
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

interface Seen {
  method: string | undefined;
  url: string | undefined;
  headers: IncomingMessage['headers'];
  body: string;
}

/** An HTTPS listener on a loopback port that presents `material`; every request it receives is kept in `seen`, whole, before `answer` replies. */
async function listener(t: TestContext, material: Material, answer: (request: IncomingMessage, response: ServerResponse) => void = (_request, response) => { response.writeHead(200).end('{}'); }): Promise<{ port: number; seen: Seen[] }> {
  const seen: Seen[] = [];
  const server = createServer({ key: material.key, cert: material.cert }, (request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      seen.push({ method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(chunks).toString('utf8') });
      answer(request, response);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  // A keep-alive connection of the caller would hold close() open.
  t.after(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
  return { port: (server.address() as AddressInfo).port, seen };
}

/** A loopback port nothing listens on. */
async function closedPort(): Promise<number> {
  const probe = createRawServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

const at = (port: number, path = '/mcp'): string => `https://127.0.0.1:${port}${path}`;
const KEY = 'synthetic-program-key-0123456789abcdef';

test('the certificate a listener presents is read as it is, DER, whatever name it was made for', async (t) => {
  const named = await certificate(t, 'IP:127.0.0.1');
  const elsewhere = await certificate(t, 'DNS:other.example');
  const one = await listener(t, named);
  const two = await listener(t, elsewhere);
  const first = await programReach.certificate('127.0.0.1', one.port);
  assert.ok(first !== null);
  assert.equal(sha256(first), sha256(named.der));
  assert.deepEqual(Buffer.from(first), named.der);
  // Reading is not trusting: a certificate made for another name, or one nobody vouches for, is read all the same; the caller compares the digest.
  const second = await programReach.certificate('127.0.0.1', two.port);
  assert.ok(second !== null);
  assert.equal(sha256(second), sha256(elsewhere.der));
  assert.deepEqual(one.seen, [], 'nothing was asked of the listener: the handshake is all there was');
  assert.deepEqual(two.seen, []);
});

test('nothing to read at a closed port or at a listener that does not speak TLS', async (t) => {
  assert.equal(await programReach.certificate('127.0.0.1', await closedPort()), null);
  const plain = createPlainServer((_request, response) => { response.writeHead(200).end('plain'); });
  await new Promise<void>((resolve) => plain.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => { plain.closeAllConnections(); plain.close(() => resolve()); }));
  assert.equal(await programReach.certificate('127.0.0.1', (plain.address() as AddressInfo).port), null);
});

test('the call carries the key as a bearer and returns the status the program answers, whatever it is', async (t) => {
  const material = await certificate(t, 'IP:127.0.0.1');
  const program = await listener(t, material, (request, response) => {
    const status = request.url === '/refused' ? 401 : request.url === '/broken' ? 500 : request.headers.authorization === `Bearer ${KEY}` ? 200 : 401;
    response.writeHead(status, { 'content-type': 'application/json' }).end('{}');
  });
  assert.equal(await programReach.ping(at(program.port), material.cert, KEY), 200);
  assert.equal(program.seen.length, 1);
  const [call] = program.seen;
  assert.equal(call!.method, 'POST');
  assert.equal(call!.url, '/mcp');
  assert.equal(call!.headers.authorization, `Bearer ${KEY}`);
  assert.equal(call!.headers['content-type'], 'application/json');
  assert.match(String(call!.headers.accept), /application\/json/);
  assert.equal(call!.headers['content-length'], String(Buffer.byteLength(call!.body)));
  assert.deepEqual(JSON.parse(call!.body), { jsonrpc: '2.0', id: 'attach', method: 'ping', params: {} });
  // Another key is the program's to refuse; the status is passed on, as are the program's other answers.
  assert.equal(await programReach.ping(at(program.port), material.cert, 'another-key'), 401);
  assert.equal(await programReach.ping(at(program.port, '/refused'), material.cert, KEY), 401);
  assert.equal(await programReach.ping(at(program.port, '/broken'), material.cert, KEY), 500);
});

test('the key is never accepted by a listener that presents another certificate than the one given', async (t) => {
  const real = await certificate(t, 'IP:127.0.0.1');
  const other = await certificate(t, 'IP:127.0.0.1');
  const program = await listener(t, real);
  assert.equal(await programReach.ping(at(program.port), other.cert, KEY), null);
  assert.deepEqual(program.seen, [], 'the handshake failed before any request: the key did not leave');
  // It is the certificate given and not a name that is trusted: a listener whose certificate is not made for the address is refused too.
  const misnamed = await certificate(t, 'DNS:other.example');
  const wrongName = await listener(t, misnamed);
  assert.equal(await programReach.ping(at(wrongName.port), misnamed.cert, KEY), null);
  assert.deepEqual(wrongName.seen, []);
  // And the right one still answers, so the refusals above are not a listener that never answered.
  assert.equal(await programReach.ping(at(program.port), real.cert, KEY), 200);
  assert.equal(program.seen.length, 1);
});

test('a certificate the program made for itself is trusted whether or not it says it is a certificate authority', async (t) => {
  for (const constraints of ['basicConstraints=CA:FALSE', 'basicConstraints=critical,CA:TRUE', 'keyUsage=digitalSignature\nextendedKeyUsage=serverAuth', '']) {
    const material = await certificate(t, 'IP:127.0.0.1', constraints);
    const program = await listener(t, material);
    assert.equal(await programReach.ping(at(program.port), material.cert, KEY), 200, JSON.stringify(constraints));
    assert.equal(sha256((await programReach.certificate('127.0.0.1', program.port))!), sha256(material.der));
  }
});

test('a redirect is returned as it is: the key follows it nowhere', async (t) => {
  const material = await certificate(t, 'IP:127.0.0.1');
  // The second listener presents the same certificate, so that a call that followed would be accepted there and its key seen.
  const second = await listener(t, material);
  const first = await listener(t, material, (_request, response) => { response.writeHead(302, { location: at(second.port) }).end(); });
  assert.equal(await programReach.ping(at(first.port), material.cert, KEY), 302);
  assert.equal(first.seen.length, 1);
  assert.deepEqual(second.seen, []);
});

test('nothing answers: a closed port, a listener that hangs up on the call, and a certificate that is no certificate', async (t) => {
  const material = await certificate(t, 'IP:127.0.0.1');
  assert.equal(await programReach.ping(at(await closedPort()), material.cert, KEY), null);
  const hangup = await listener(t, material, (request) => { request.socket.destroy(); });
  assert.equal(await programReach.ping(at(hangup.port), material.cert, KEY), null);
  assert.equal(hangup.seen.length, 1, 'the call reached the listener, which gave no answer');
  const program = await listener(t, material);
  assert.equal(await programReach.ping(at(program.port), 'not a certificate', KEY), null);
  assert.deepEqual(program.seen, []);
});
