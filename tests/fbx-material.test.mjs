import test from 'node:test'; import assert from 'node:assert/strict';
import { fbxToGltf } from '../src/fbx-to-gltf.js'; import { attachTexture, openModel } from '../src/project.js'; import { check, compose } from '../src/vrm.js'; import { readLook } from '../src/mtoon.js'; import { applySettings, saveSettings } from '../src/settings.js'; import { BinWriter, writeGlb } from '../src/glb.js';

const N = (name, props = [], children = []) => ({ name, props, children }), P = o => N('Properties70', [], Object.entries(o).map(([k, v]) => N('P', [k, '', '', 'A', ...[v].flat()])));
const PNG = n => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, n]);
// 三角形 1 枚と素材 1 つの FBX。links は [接続名, ファイル名, 埋め込む中身]
function convert(material, links = []) {
  const objects = [N('Model', [1n, 'M', 'Mesh']), N('Geometry', [2n, 'g', 'Mesh'], [N('Vertices', [new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0])]), N('PolygonVertexIndex', [new Int32Array([0, 1, ~2])])]), N('Material', [3n, 'skin', ''], [P(material)])], con = [N('C', ['OO', 1n, 0n]), N('C', ['OO', 2n, 1n]), N('C', ['OO', 3n, 1n])];
  links.forEach(([rel, file, bytes], i) => { const id = BigInt(10 + i); objects.push(N('Texture', [id, 't', ''], [N('RelativeFilename', ['tex\\' + file])])); con.push(N('C', ['OP', id, 3n, rel])); if (bytes) { objects.push(N('Video', [id + 100n, 'v', 'Clip'], [N('Content', [bytes])])); con.push(N('C', ['OO', id + 100n, id])); } });
  const { doc, textures, warnings } = fbxToGltf({ version: 7400, roots: [N('Objects', [], objects), N('Connections', [], con)] }); return { m: doc.json.materials[0], t: textures[0], warnings, json: doc.json };
}
test('FBX の法線マップと発光の画像を見つける', () => {
  const { t, m, warnings } = convert({ BumpFactor: .5 }, [['DiffuseColor', 'c.png'], ['NormalMap', 'n.png'], ['EmissiveColor', 'e.png', PNG(1)]]); assert.deepEqual([t.file, t.normal.file, t.normal.scale, t.glow.file, t.glow.bytes[9]], ['c.png', 'n.png', .5, 'e.png', 1]); assert.deepEqual(m.emissiveFactor, [1, 1, 1]); assert.deepEqual(warnings, []);
});
test('Bump は、法線マップと分かる名前のときだけ使う', () => {
  for (const f of ['body_normal.png', 'body_N.png', '体_法線.png']) assert.equal(convert({}, [['Bump', f]]).t.normal.file, f); const { t, warnings } = convert({}, [['Bump', 'height.png']]); assert.equal(t.normal.file, ''); assert.match(warnings[0], /height\.png/);
  assert.equal(convert({}, [['Bump', 'x_normal.png'], ['NormalMap', 'y.png']]).t.normal.file, 'y.png');
});
test('発光の色と強さを読む', () => {
  assert.equal(convert({}).m.emissiveFactor, undefined); assert.equal(convert({ EmissiveColor: [1, 1, 1], EmissiveFactor: 0 }).m.emissiveFactor, undefined); assert.deepEqual(convert({ EmissiveColor: [1, 0, 0], EmissiveFactor: .5 }).m.emissiveFactor, [.5, 0, 0]);
  const { m, json } = convert({ EmissiveColor: [1, 0, 0], EmissiveFactor: 3 }); assert.equal(readLook(m).glowStrength, 3); assert.deepEqual(m.emissiveFactor, [1, 0, 0]); assert.deepEqual(json.extensionsUsed, ['KHR_materials_emissive_strength']);
});
async function state() {
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], materials: [{ name: 'x', emissiveFactor: [1, 1, 1] }] }, w = new BinWriter(json); json.meshes = [{ primitives: [{ material: 0, attributes: { POSITION: w.accessor(new Float32Array(9), 'VEC3', { minmax: true }) } }] }]; const u = writeGlb(w.finish());
  const s = await openModel('a.glb', u.buffer.slice(u.byteOffset, u.byteOffset + u.length)); s.materials[0].maps.normal = { file: 'N.png', bytes: null, scale: .5 }; s.materials[0].maps.glow.file = 'e.png'; return s;
}
test('画像を名前で結び付けて書き出し、見つからない間は光らせない', async () => {
  const s = await state(); assert.equal(compose(s).json.materials[0].emissiveFactor, undefined); assert.equal(check(s).warnings.filter(w => /未読み込み/.test(w)).length, 2);
  const n = PNG(1); assert.equal(attachTexture(s, 'n.PNG', n), 1); assert.equal(attachTexture(s, 'e.png', PNG(2)), 1); s.materials[0].bytes = n; const { json } = compose(s), m = json.materials[0];
  assert.deepEqual([m.normalTexture, m.emissiveTexture, m.emissiveFactor], [{ scale: .5, index: 0 }, { index: 1 }, [1, 1, 1]]); assert.equal(json.images.length, 2); assert.equal(check(s).warnings.filter(w => /未読み込み/.test(w)).length, 0); // 同じ画像は 1 つにまとめる
  s.materials[0].shading = 'unlit'; assert.equal(compose(s).json.materials[0].normalTexture, undefined);
});
test('画像の割り当てを設定ファイルに保存する', async () => {
  const a = await state(), b = await state(); a.materials[0].maps.normal.file = 'new.png'; const old = b.materials[0].maps.normal; old.bytes = PNG(3); applySettings(b, saveSettings(a)); assert.deepEqual([old.file, old.bytes, old.embedded.file], ['new.png', null, 'N.png']); assert.deepEqual(saveSettings(b), saveSettings(a));
});
