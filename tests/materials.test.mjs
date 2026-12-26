import test from 'node:test'; import assert from 'node:assert/strict';
import { listMaterials, sourceImages } from '../src/materials.js'; import { openModel } from '../src/project.js'; import { BinWriter, writeGlb } from '../src/glb.js';

const PNG = n => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, n]);
async function open() {
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 1] }], nodes: [{ name: 'Body', mesh: 0 }, { name: 'Hair', mesh: 1 }], textures: [{ source: 0 }, { extensions: { EXT_texture_webp: { source: 0 } } }] }, w = new BinWriter(json);
  json.images = [{ name: 'skin', mimeType: 'image/png', bufferView: w.view(PNG(7)) }]; const prim = material => ({ material, attributes: { POSITION: w.accessor(new Float32Array(9), 'VEC3', { minmax: true }) } });
  json.materials = [{ name: 'a', pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, .5], baseColorTexture: { index: 0 }, roughnessFactor: .3 }, normalTexture: { index: 1 }, alphaMode: 'MASK', doubleSided: true }, { extensions: { KHR_materials_unlit: {}, VRMC_materials_mtoon: { shadeColorFactor: [0, 1, 0], matcapTexture: { index: 0 } } } }, { extensions: { KHR_materials_unlit: {} } }];
  json.meshes = [{ primitives: [prim(0), prim(1)] }, { primitives: [prim(0)] }]; const u = writeGlb(w.finish()); return openModel('a.glb', u.buffer.slice(u.byteOffset, u.byteOffset + u.length));
}
test('マテリアルの値、使用メッシュ、画像を一覧にする', async () => {
  const [a, b, c] = listMaterials(await open()); assert.deepEqual([a.name, a.kind, a.meshes, a.triangles, a.color, a.alpha, a.metallic, a.roughness, a.alphaMode, a.cutoff, a.doubleSided], ['a', 'pbr', ['Body', 'Hair'], 2, [1, 0, 0], .5, 1, .3, 'MASK', .5, true]);
  assert.deepEqual(a.textures.map(t => [t.label, t.file, t.bytes?.[9], t.unsupported]), [['基本色', 'skin', 7, false], ['法線', '', undefined, true]]);
  assert.deepEqual([b.name, b.kind, b.shade, b.textures.map(t => t.label)], ['material_1', 'mtoon', [0, 1, 0], ['MatCap']]); assert.deepEqual([c.kind, c.meshes, c.triangles, c.shade], ['unlit', [], 0, undefined]);
});
test('画面で編集しても、一覧は読み込んだ時点の値のまま', async () => {
  const s = await open(), before = structuredClone(listMaterials(s)); Object.assign(s.materials[0], { file: 'new.png', bytes: PNG(9), shading: 'unlit', alphaMode: 'BLEND', doubleSided: false }); s.materials[0].look.glowColor = [1, 1, 1]; assert.deepEqual(structuredClone(listMaterials(s)), before);
});
test('FBX は元の画像の名前と中身を別に持つ', () => {
  const sources = sourceImages([{ file: 'c.png', bytes: PNG(1), normal: { file: 'n.png', bytes: null }, glow: { file: '', bytes: null } }, { file: 'c.tga', bytes: new Uint8Array(20) }, undefined]);
  assert.deepEqual(sources.map(l => l.map(t => [t.label, t.file, t.bytes?.[9], t.unsupported])), [[['基本色', 'c.png', 1, false], ['法線', 'n.png', undefined, false]], [['基本色', 'c.tga', undefined, true]], []]);
  const [m] = listMaterials({ doc: { json: { materials: [{ name: 'x' }], meshes: [], nodes: [] } }, sources }); assert.deepEqual([m.kind, m.textures], ['fbx', sources[0]]);
});
