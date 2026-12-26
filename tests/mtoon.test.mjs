import test from 'node:test'; import assert from 'node:assert/strict';
import { BinWriter, writeGlb } from '../src/glb.js'; import { openModel } from '../src/project.js'; import { compose } from '../src/vrm.js'; import { toHex, fromHex, shareLook } from '../src/mtoon.js'; import { applySettings, saveSettings } from '../src/settings.js';

async function open(material, name = 'a.glb') {
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Body', mesh: 0 }], materials: [{ name: 'x', ...material }], extensionsUsed: Object.keys(material.extensions ?? {}) }, w = new BinWriter(json);
  json.meshes = [{ primitives: [{ material: 0, attributes: { POSITION: w.accessor(new Float32Array(9), 'VEC3', { minmax: true }) } }] }]; const u = writeGlb(w.finish()); return openModel(name, u.buffer.slice(u.byteOffset, u.byteOffset + u.length));
}
const out = s => { const { json } = compose(s), m = json.materials[0]; return { m, mt: m.extensions?.VRMC_materials_mtoon, used: json.extensionsUsed }; };
test('輪郭線、リムライト、発光を新しく付けられる', async () => {
  const s = await open({}); assert.equal(out(s).mt.outlineWidthMode, 'none'); assert.equal(out(s).m.emissiveFactor, undefined);
  Object.assign(s.materials[0].look, { outlineMode: 'worldCoordinates', outlineWidth: .002, outlineColor: [.1, 0, 0], rimColor: [0, .5, 1], rimPower: 8, glowColor: [1, 0, 0], glowStrength: 3 }); const { m, mt, used } = out(s);
  assert.deepEqual([mt.outlineWidthMode, mt.outlineWidthFactor, mt.outlineColorFactor], ['worldCoordinates', .002, [.1, 0, 0]]); assert.deepEqual([mt.parametricRimColorFactor, mt.parametricRimFresnelPowerFactor, mt.parametricRimLiftFactor], [[0, .5, 1], 8, undefined]);
  assert.deepEqual([m.emissiveFactor, m.extensions.KHR_materials_emissive_strength.emissiveStrength], [[1, 0, 0], 3]); assert.ok(used.includes('KHR_materials_emissive_strength'));
});
test('PBR は発光だけ、Unlit は何も書かない', async () => {
  const s = await open({}); Object.assign(s.materials[0].look, { rimColor: [1, 1, 1], glowColor: [0, 1, 0], glowStrength: 2 }); s.materials[0].shading = 'pbr'; assert.deepEqual(out(s).m.emissiveFactor, [0, 1, 0]); assert.equal(out(s).mt, undefined);
  s.materials[0].shading = 'unlit'; const { m, used } = out(s); assert.equal(m.emissiveFactor, undefined); assert.deepEqual(Object.keys(m.extensions), ['KHR_materials_unlit']); assert.ok(!used.includes('KHR_materials_emissive_strength'));
});
test('読み込んだ発光の強さを 1 に戻すと、拡張を外す', async () => {
  const s = await open({ emissiveFactor: [1, .5, 0], extensions: { KHR_materials_emissive_strength: { emissiveStrength: 4 } } }); assert.equal(s.materials[0].look.glowStrength, 4); assert.equal(out(s).m.extensions.KHR_materials_emissive_strength.emissiveStrength, 4);
  s.materials[0].look.glowStrength = 1; assert.equal(out(s).m.extensions.KHR_materials_emissive_strength, undefined); assert.deepEqual(out(s).m.emissiveFactor, [1, .5, 0]);
});
test('差分ファイルの不正な見た目の値は使わない', async () => {
  const s = await open({}), before = saveSettings(s); applySettings(s, { format: 'vssemble', version: 1, materials: { x: { look: { outlineMode: '太い', outlineWidth: -1, rimColor: [1, 2], glowColor: '#fff', rimPower: '3' } } } }); assert.deepEqual(saveSettings(s), before); assert.match(s.warnings.at(-1), /x\.look\.outlineMode/);
});
test('色の換算は往復で変わらない', () => { for (const c of ['#000000', '#ffffff', '#0a80f3', '#010203']) assert.equal(toHex(fromHex(c)), c); assert.ok(Math.abs(fromHex('#808080')[0] - .2159) < 1e-3); });
test('選んだ項目だけを、使えるほかの素材に写す', () => {
  const mat = (shading, n) => ({ shading, look: { outlineMode: 'none', outlineWidth: n, outlineColor: [n, 0, 0], outlineMix: 1, rimColor: [n, n, n], rimPower: 5, rimLift: 0, glowColor: [n, 0, 0], glowStrength: 1 } }), list = [mat('mtoon', .1), mat('mtoon', .2), mat('unlit', .3), mat('pbr', .4)];
  list[0].look.outlineMode = 'worldCoordinates'; const before = structuredClone(list); assert.equal(shareLook(list, list[0], 'outline'), 1); assert.deepEqual(list[1].look, { ...before[1].look, outlineMode: 'worldCoordinates', outlineWidth: .1, outlineColor: [.1, 0, 0] }); assert.deepEqual([list[2], list[3]], [before[2], before[3]]);
  assert.equal(shareLook(list, list[0], 'glow'), 2); assert.deepEqual(list[3].look, { ...before[3].look, glowColor: [.1, 0, 0] }); list[0].look.glowColor[0] = 1; assert.equal(list[1].look.glowColor[0], .1); // 色の配列を共有しない
});
