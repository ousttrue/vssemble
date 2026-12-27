import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import { localPlugin, parseArgs } from '../local/plugin.js';

const DIFF = JSON.stringify({ format: 'vssemble', version: 1, meta: { name: 'あ' } });
async function setup(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vssemble-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [f, v] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), v); }
  return { root, at: f => path.join(root, f), text: f => fs.readFileSync(path.join(root, f), 'utf8') };
}
async function serve(t, target) {
  let handle; localPlugin(target).configureServer({ middlewares: { use: (p, h) => { assert.equal(p, '/__local'); handle = h; } } });
  const s = http.createServer(handle); await new Promise(r => s.listen(0, '127.0.0.1', r)); t.after(() => s.close());
  // fetch は sec-fetch-site を書き換えるので、http で送る
  return (method, url, { body, base = '', site = 'same-origin' } = {}) => new Promise((ok, ng) => { const q = http.request({ port: s.address().port, host: '127.0.0.1', method, path: url, headers: { 'sec-fetch-site': site, 'x-base': base }, agent: false }, async r => { let text = ''; for await (const c of r) text += c; ok({ status: r.statusCode, text }); }); q.on('error', ng); q.end(body); });
}
test('ローカル: 引数からモデルを1つ選び、間違いは理由を付けて断る', async t => {
  const { root, at } = await setup(t, { 'a.fbx': '', 'b.glb': '', 'tex/x.png': '', 'a.vssemble.json': DIFF, 'c.txt': '' });
  assert.deepEqual(await parseArgs(['a.fbx', 'tex'], root), { model: at('a.fbx'), extras: [at('tex')], out: root }); assert.equal((await parseArgs(['a.fbx', '--out', 'tex'], root)).out, at('tex')); await assert.rejects(parseArgs(['a.fbx', '--out', 'no'], root), /--out/); await assert.rejects(parseArgs(['a.fbx', '--out'], root), /--out/);
  await assert.rejects(parseArgs(['a.fbx', 'b.glb'], root), /1つ/); await assert.rejects(parseArgs(['tex'], root), /1つ/); await assert.rejects(parseArgs(['no.fbx'], root), /見つかりません/); await assert.rejects(parseArgs(['a.fbx', 'a.vssemble.json'], root), /自動/); await assert.rejects(parseArgs(['c.txt'], root), /対応していない/);
});
test('ローカル: 画像を集め、保存を重ねても続きから読める', async t => {
  const { at, text } = await setup(t, { 'm/a.fbx': 'MODEL', 'm/x.png': '1', 'm/sub/x.png': '22', 'm/.git/y.png': '', 'other/z.tga': '333', 'vssemble.json': DIFF }), call = await serve(t, { model: at('m/a.fbx'), extras: [at('other')] }), list = async () => JSON.parse((await call('GET', '/list')).text);
  let l = await list(); assert.deepEqual(l.images.map(i => [i.name, i.size]), [['x.png', 2], ['x.png', 1], ['z.tga', 3]]); assert.equal((await call('GET', `/file/${l.model.id}`)).text, 'MODEL'); assert.equal((await call('GET', '/file/99')).status, 404);
  assert.deepEqual(l.settings, { name: 'vssemble.json', text: DIFF, base: '' }); assert.equal(l.target.path, at('m/a.vssemble.json'));
  const first = await call('PUT', '/settings', { body: DIFF }); assert.equal(first.status, 200); const next = DIFF.replace('あ', 'い'); assert.equal((await call('PUT', '/settings', { body: next, base: first.text })).status, 200);
  l = await list(); assert.equal(l.settings.name, 'a.vssemble.json'); assert.equal(l.settings.text, next); assert.equal(text('vssemble.json'), DIFF); assert.deepEqual(fs.readdirSync(at('m')).sort(), ['.git', 'a.fbx', 'a.vssemble.json', 'sub', 'x.png']);
});
test('ローカル: 読み込んでいない内容、壊れた内容、ほかのサイトからの要求では上書きしない', async t => {
  const { at, text } = await setup(t, { 'a.fbx': '', 'a.vssemble.json': DIFF }), call = await serve(t, { model: at('a.fbx') }), { base } = JSON.parse((await call('GET', '/list')).text).settings;
  assert.equal((await call('PUT', '/settings', { body: DIFF })).status, 409); assert.equal((await call('PUT', '/settings', { body: '{}', base })).status, 400);
  for (const site of ['cross-site', 'same-site', 'none']) { assert.equal((await call('PUT', '/settings', { body: DIFF, base, site })).status, 403); assert.equal((await call('GET', '/list', { site })).status, 403); }
  fs.writeFileSync(at('a.vssemble.json'), 'hand'); assert.equal((await call('PUT', '/settings', { body: DIFF, base })).status, 409); assert.equal(text('a.vssemble.json'), 'hand');
});
test('ローカル: VRM と差分ファイルを出力先に上書きし、入力の VRM は残す', async t => {
  const { at, text } = await setup(t, { 'a.fbx': '', 'b.vrm': 'SOURCE', 'out/a.vrm': 'old' }), glb = Buffer.from('glTF\x02\0\0\0\x0c\0\0\0', 'latin1');
  const call = await serve(t, { model: at('a.fbx'), out: at('out') }); assert.equal((await call('PUT', '/vrm', { body: 'x' })).status, 400); assert.equal(text('out/a.vrm'), 'old');
  assert.equal((await call('PUT', '/vrm', { body: glb })).status, 200); assert.equal((await call('PUT', '/settings', { body: DIFF })).status, 200); assert.equal(text('out/a.vrm'), glb.toString()); assert.equal(JSON.parse((await call('GET', '/list')).text).settings.name, 'a.vssemble.json'); assert.ok(!fs.existsSync(at('a.vssemble.json')));
  const vrm = await serve(t, { model: at('b.vrm') }); assert.equal((await vrm('PUT', '/vrm', { body: glb })).status, 200); assert.equal(text('b.vrm'), 'SOURCE'); assert.ok(fs.existsSync(at('b.vssemble.vrm')));
});
