import test from 'node:test'; import assert from 'node:assert/strict';
import { BinWriter, parseGlb, readAccessor, writeGlb } from '../src/glb.js'; import { bakeMorphs, bakedDoc, unbakeMorphs } from '../src/bake.js'; import { listMorphs } from '../src/expressions.js'; import { openModel } from '../src/project.js'; import { applySettings, parseSettings, saveSettings } from '../src/settings.js'; import { compose } from '../src/vrm.js';

const ab = u => u.buffer.slice(u.byteOffset, u.byteOffset + u.length), near = (a, b) => { assert.equal(a.length, b.length); a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-5, `${[...a]} / ${b}`)); };
const QUAD = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], UP = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], TILT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1]; // +Z 向きの板。tilt は上の辺を手前へ 1 動かし、45° 傾ける
async function open({ normals = false, weights = [0, 0], nodes = 1, tangent = false, prims = 1 } = {}) {
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: Array.from({ length: nodes }, (_, i) => i) }], nodes: Array.from({ length: nodes }, (_, i) => ({ name: 'N' + i, mesh: 0 })), materials: [{}] }, w = new BinWriter(json), f = (a, t = 'VEC3', o) => w.accessor(new Float32Array(a), t, o);
  const attributes = { POSITION: f(QUAD, 'VEC3', { minmax: true }), NORMAL: f(UP), ...(tangent && { TANGENT: f([0, 1, 0, -1, 0, 1, 0, -1, 0, 1, 0, -1, 0, 1, 0, -1], 'VEC4') }) }, targets = [{ POSITION: f(TILT), ...(normals && { NORMAL: f([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]) }) }, { POSITION: w.sparseVec3(4, [0], new Float32Array([-1, 0, 0])), ...(normals && { NORMAL: f(Array(12).fill(0)) }) }], indices = w.accessor(new Uint16Array([0, 1, 2, 0, 2, 3]), 'SCALAR');
  json.meshes = [{ weights, extras: { targetNames: ['tilt', 'pull'] }, primitives: Array.from({ length: prims }, () => ({ material: 0, attributes, targets, indices })) }]; return openModel('a.glb', ab(writeGlb(w.finish())));
}
const bake = (s, v) => bakeMorphs(s, new Map(listMorphs(s.doc.json).filter(m => m.name in v).map(m => [m, v[m.name]]))), get = (d, k = 'POSITION', mesh = 0, p = 0) => [...readAccessor(d, d.json.meshes[mesh].primitives[p].attributes[k])], R = Math.SQRT1_2;

test('動かした形を元の形にし、モーフの差分と state.doc は変えない', async () => {
  const s = await open(), before = JSON.stringify(s.doc.json), bin = s.doc.bin.slice(); bake(s, { tilt: .5 }); const d = compose(s); near(get(d), [0, 0, 0, 1, 0, 0, 1, 1, .5, 0, 1, .5]); assert.deepEqual(d.json.meshes[0].primitives[0].targets, s.doc.json.meshes[0].primitives[0].targets); assert.equal(JSON.stringify(s.doc.json), before); assert.deepEqual(s.doc.bin, bin);
  assert.deepEqual(d.json.accessors[d.json.meshes[0].primitives[0].attributes.POSITION].max, [1, 1, .5]); near(get(parseGlb(ab(writeGlb(d)))), get(d));
});
test('重ねて固定すると値を足し、取り消すと元に戻る', async () => { const s = await open(); bake(s, { tilt: .5 }); bake(s, { tilt: .25, pull: 1 }); assert.deepEqual(s.baked.map(b => b.weight), [.75, 1]); near(get(compose(s)), [-1, 0, 0, 1, 0, 0, 1, 1, .75, 0, 1, .75]); s.baked = []; near(get(compose(s)), QUAD); });
test('取り消すと、同じ形になるスライダーの値を返す', async () => {
  const s = await open({ weights: [.5, 0] }), [tilt, pull] = listMorphs(s.doc.json); bake(s, { tilt: 0, pull: .8 }); const v = unbakeMorphs(s, new Map([[tilt, 0], [pull, .4]])); assert.deepEqual(s.baked, []); assert.deepEqual([...v], [['0:0', 0], ['0:1', 1.2]]);
  bakeMorphs(s, new Map([[tilt, v.get('0:0')], [pull, v.get('0:1')]])); near(get(compose(s)), [-1.2, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
});
test('初期ウェイトも形に含め、固定したあとは 0 にする', async () => {
  const a = await open({ weights: [.5, 0] }); bake(a, { pull: 1 }); near(get(compose(a)), [-1, 0, 0, 1, 0, 0, 1, 1, .5, 0, 1, .5]); assert.deepEqual(compose(a).json.meshes[0].weights, [0, 0]);
  const b = await open({ weights: [.5, 0] }); bake(b, { tilt: 0 }); assert.deepEqual(b.baked, [{ node: 0, index: 0, weight: 0 }]); near(get(compose(b)), QUAD); assert.deepEqual(compose(b).json.meshes[0].weights, [0, 0]); assert.deepEqual(b.doc.json.meshes[0].weights, [.5, 0]);
});
test('法線の差分がなければ面の向きに合わせて回し、あればそれを使う', async () => {
  const a = await open({ tangent: true }); bake(a, { tilt: 1 }); near(get(compose(a), 'NORMAL'), Array(4).fill([0, -R, R]).flat()); near(get(compose(a), 'TANGENT'), Array(4).fill([0, R, R, -1]).flat());
  const b = await open({ normals: true }); bake(b, { tilt: 1 }); near(get(compose(b), 'NORMAL'), Array(4).fill([R, 0, R]).flat());
});
test('同じメッシュを違う形で使うノードは、メッシュを分ける', async () => {
  const s = await open({ nodes: 3 }), [m] = listMorphs(s.doc.json); bakeMorphs(s, new Map([[m, 1]])); const d = bakedDoc(s); assert.deepEqual(d.json.nodes.map(n => n.mesh), [0, 1, 1]); near(get(d, 'POSITION', 0), [0, 0, 0, 1, 0, 0, 1, 1, 1, 0, 1, 1]); near(get(d, 'POSITION', 1), QUAD); assert.equal(s.doc.json.meshes.length, 1);
});
test('頂点を共有する primitive は、固定しても共有する', async () => { const s = await open({ prims: 2 }); bake(s, { tilt: 1 }); const [a, b] = compose(s).json.meshes[0].primitives; assert.deepEqual(a.attributes, b.attributes); });
test('差分ファイルに名前と値を記録し、2 回適用しても同じ形になる', async () => {
  const a = await open(), b = await open(); assert.equal(saveSettings(a).bakedMorphs, undefined); bake(a, { tilt: .5 }); const saved = parseSettings(JSON.stringify(saveSettings(a))); assert.deepEqual(saved.bakedMorphs, [{ morph: 'N0/tilt', weight: .5 }]); applySettings(b, saved); applySettings(b, saved); assert.deepEqual(b.baked, a.baked); near(get(compose(b)), get(compose(a)));
  applySettings(b, { format: 'vssemble', version: 1, bakedMorphs: [{ morph: 'N0/none', weight: 1 }, { morph: 'N0/pull', weight: 'x' }, null] }); assert.deepEqual(b.baked, []); assert.match(b.warnings.join(), /モーフ「N0\/none」.*bakedMorphs\.N0\/pull/s);
});
