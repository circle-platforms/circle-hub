import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { sendConsoleAsset } from './assets.ts';
import { FONTS, FONT_CSS } from './fonts.ts';
import { CSS } from './style.ts';
import { CONTENT_SECURITY_POLICY } from './html.ts';

test('a font of the design library is a console asset at its hash: the bytes the library ships, cached for good', async (t) => {
  const server = createServer((request, response) => sendConsoleAsset(request, response, new URL(request.url ?? '/', 'http://console')));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const font = FONTS.find((face) => face.family === 'IBM Plex Sans SC' && face.weight === 400)!;
  const reply = await fetch(base + font.path);
  assert.equal(reply.status, 200);
  assert.equal(reply.headers.get('content-type'), 'font/woff2');
  assert.equal(reply.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal(reply.headers.get('x-content-type-options'), 'nosniff');
  const bytes = Buffer.from(await reply.arrayBuffer());
  assert.equal(createHash('sha256').update(bytes).digest('base64'), font.sha256);
  assert.equal(Number(reply.headers.get('content-length')), bytes.length);
  assert.equal((await fetch(base + font.path, { headers: { 'if-none-match': reply.headers.get('etag')! } })).status, 304);
  const head = await fetch(base + font.path, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal((await head.arrayBuffer()).byteLength, 0);
  assert.equal((await fetch(base + font.path, { method: 'POST' })).status, 405);
  for (const path of [`${font.path}?v=1`, `/console/assets/${'0'.repeat(64)}.woff2`, `/console/assets/${font.file}`, `/console/assets/fonts/${font.file}`]) {
    assert.equal((await fetch(base + path)).status, 404, path);
  }
});

test('the style sheet names every font at its asset path, and the policy takes fonts from this console only', () => {
  assert.ok(CSS.startsWith(FONT_CSS));
  assert.equal(new Set(FONTS.map((font) => font.path)).size, FONTS.length);
  for (const font of FONTS) assert.ok(FONT_CSS.includes(`src: url("${font.path}") format("woff2")`), font.file);
  assert.ok(CONTENT_SECURITY_POLICY.split('; ').includes("font-src 'self'"));
});
