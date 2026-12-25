import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import config, { devCsp } from '../vite.config.js';
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
test('公開用HTMLは外部通信を許可せず、開発時だけ緩和する', () => {
  assert.match(html, /default-src 'none'/); assert.doesNotMatch(html, /connect-src|unsafe-inline/);
  assert.equal(devCsp.apply, 'serve'); assert.match(devCsp.transformIndexHtml(html), /connect-src 'self' ws:/);
  assert.equal(config.base, './'); assert.equal(config.server.host, 'localhost');
});
