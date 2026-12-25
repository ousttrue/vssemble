import test from 'node:test'; import assert from 'node:assert/strict';
import { BinWriter, writeGlb } from '../src/glb.js'; import { attachTexture, openModel } from '../src/project.js'; import { check, compose } from '../src/vrm.js'; import { applySettings, saveSettings } from '../src/settings.js';

const PNG = n => new Uint8Array([0x89, 0x50, 0x4e, 0x47, n, 200, 255]);
// images[0] は素材とサムネイルの共用、images[1] はサムネイル専用
async function open(thumbnailImage) {
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], materials: [{ name: 'x', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }], textures: [{ source: 0 }] }, w = new BinWriter(json);
  json.images = [1, 2].map(n => ({ mimeType: 'image/png', bufferView: w.view(PNG(n)) })); json.meshes = [{ primitives: [{ material: 0, attributes: { POSITION: w.accessor(new Float32Array(9), 'VEC3', { minmax: true }) } }] }];
  if (thumbnailImage !== undefined) json.extensions = { VRMC_vrm: { specVersion: '1.0', meta: { name: 'a', authors: ['b'], thumbnailImage }, humanoid: { humanBones: {} } } }; const u = writeGlb(w.finish()); return openModel('a.glb', u.buffer.slice(u.byteOffset, u.byteOffset + u.length));
}
const out = s => { const { json, bin } = compose(s), i = json.extensions.VRMC_vrm.meta.thumbnailImage, v = json.bufferViews[json.images[i]?.bufferView]; return { i, n: v && bin[v.byteOffset + 4], count: json.images.length, source: json.images[json.textures[0].source].bufferView }; };
test('サムネイルを付け、差し替え、外せる', async () => {
  const s = await open(); assert.equal(out(s).i, undefined); s.thumbnail.bytes = PNG(9); assert.deepEqual(out(s), { i: 2, n: 9, count: 3, source: 0 });
  const own = await open(1); assert.equal(out(own).n, 2); own.thumbnail.bytes = PNG(9); assert.deepEqual(out(own), { i: 1, n: 9, count: 2, source: 0 });
  const shared = await open(0); shared.thumbnail.bytes = PNG(9); assert.deepEqual(out(shared), { i: 2, n: 9, count: 3, source: 0 }); // 素材の画像は書き換えない
  delete own.meta.thumbnailImage; own.thumbnail = { file: '', bytes: null }; assert.equal(out(own).i, undefined);
});
test('設定ファイルに、画像の名前か撮影した画像を記録する', async () => {
  const a = await open(), b = await open(); a.thumbnail = { file: 'T.png', bytes: PNG(9) }; applySettings(b, saveSettings(a)); assert.deepEqual(b.thumbnail, { file: 'T.png', bytes: null }); assert.ok(check(b).warnings.some(w => /サムネイル「T\.png」/.test(w))); assert.equal(attachTexture(b, 't.PNG', PNG(9)), 1); assert.equal(out(b).n, 9);
  a.thumbnail = { file: '撮影', bytes: new Uint8Array(20000).map((_, i) => PNG(9)[i] ?? i), captured: true }; applySettings(b, JSON.parse(JSON.stringify(saveSettings(a)))); assert.deepEqual(b.thumbnail.bytes, a.thumbnail.bytes); assert.ok(b.thumbnail.captured);
  for (const thumbnail of [3, 'data:image/png;base64,AAAA', 'data:image/png;base64,%%']) { const s = await open(); applySettings(s, { format: 'vssemble', version: 1, thumbnail }); assert.equal(s.thumbnail.bytes, null); assert.match(s.warnings.at(-1), /thumbnail/); }
});
