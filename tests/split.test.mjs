import test from 'node:test'; import assert from 'node:assert/strict';
import { BinWriter, parseGlb, readAccessor, writeGlb } from '../src/glb.js'; import { listMorphs } from '../src/expressions.js'; import { openModel } from '../src/project.js'; import { applySettings, parseSettings, saveSettings } from '../src/settings.js'; import { missingWinks, splitBlink } from '../src/split.js'; import { compose } from '../src/vrm.js';

const ab = u => u.buffer.slice(u.byteOffset, u.byteOffset + u.length), X = [.05, .03, 0, -.03, -.05, 0]; // 左目 2 点、中央 1 点、右目 2 点、動かない 1 点
// sign を -1 にすると、後ろ向き（モデルの左が -X）になる。moves は頂点ごとの下向きの移動量
async function open({ sign = 1, moves = { eye_blink: [1, 1, 1, 1, 1, 0] }, prims = 1, shift = 0 } = {}) {
  const names = Object.keys(moves), json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 4] }], nodes: [{ name: 'Hips', translation: [shift, 1, 0], children: [1, 2, 3] }, { name: 'Head', translation: [0, .5, 0] }, { name: 'LeftArm', translation: [.2 * sign, .3, 0] }, { name: 'RightArm', translation: [-.2 * sign, .3, 0] }, { name: 'Face', mesh: 0, skin: 0 }], skins: [{ joints: [0, 1, 2, 3] }], materials: [{ name: 'm' }] }, w = new BinWriter(json), n = X.length;
  json.skins[0].inverseBindMatrices = w.accessor(new Float32Array([[0, -1, 0], [0, -1.5, 0], [-.2 * sign, -1.3, 0], [.2 * sign, -1.3, 0]].flatMap(t => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...t, 1])), 'MAT4');
  const attributes = { POSITION: w.accessor(new Float32Array(X.flatMap(x => [x * sign, 1.55, .1])), 'VEC3', { minmax: true }), JOINTS_0: w.accessor(new Uint16Array(n * 4).fill(1), 'VEC4'), WEIGHTS_0: w.accessor(new Float32Array(n * 4).map((_, i) => i % 4 ? 0 : 1), 'VEC4') };
  const targets = names.map(k => { const ix = moves[k].flatMap((m, i) => m ? [i] : []), d = y => w.sparseVec3(n, ix, new Float32Array(ix.flatMap(i => [0, y * moves[k][i], 0]))); return { POSITION: d(-.01), NORMAL: d(.5) }; });
  json.meshes = [{ weights: names.map(() => 0), extras: { targetNames: names }, primitives: Array.from({ length: prims }, () => ({ material: 0, attributes, targets, indices: w.accessor(new Uint16Array([0, 1, 5, 3, 4, 5]), 'SCALAR') })) }]; return openModel('a.glb', ab(writeGlb(w.finish())));
}
const delta = ({ json, bin }, index, k = 'POSITION', p = 0) => [...readAccessor({ json, bin }, json.meshes[0].primitives[p].targets[index][k])].filter((_, i) => i % 3 === 1).map(v => Math.round(v * 1e5) / 1e5 || 0);

test('両目のモーフを左右に分け、足すと元に戻る', async () => {
  const s = await open({ prims: 2 }), old = structuredClone(s.doc.json.meshes[0].primitives[0].targets[0]); assert.deepEqual(missingWinks(s), ['blinkLeft', 'blinkRight']); assert.deepEqual(splitBlink(s), ['blinkLeft', 'blinkRight']); assert.deepEqual(missingWinks(s), []);
  assert.deepEqual(listMorphs(s.doc.json).map(m => m.name), ['eye_blink', 'eye_blink_left', 'eye_blink_right']); assert.deepEqual(s.expressions.blinkLeft.binds, [{ node: 4, index: 1, weight: 1 }]); assert.deepEqual(s.expressions.blinkRight.binds, [{ node: 4, index: 2, weight: 1 }]); assert.deepEqual(s.expressions.blink.binds, [{ node: 4, index: 0, weight: 1 }]);
  for (const p of [0, 1]) { assert.deepEqual(delta(s.doc, 1, 'POSITION', p), [-.01, -.01, -.005, 0, 0, 0]); assert.deepEqual(delta(s.doc, 2, 'POSITION', p), [0, 0, -.005, -.01, -.01, 0]); assert.deepEqual(delta(s.doc, 1, 'NORMAL', p), [.5, .5, .25, 0, 0, 0]); }
  const m = s.doc.json.meshes[0]; assert.deepEqual(m.weights, [0, 0, 0]); assert.deepEqual(m.primitives[0].targets[0], old); assert.deepEqual(m.primitives[0].targets[1], m.primitives[1].targets[1]); // 共有する頂点では、データも共有する
});
test('後ろ向きや、原点からずれたモデルでも、モデルの左を左目にする', async () => { for (const o of [{ sign: -1 }, { shift: 3 }]) { const s = await open(o); splitBlink(s); assert.deepEqual(delta(s.doc, 1), [-.01, -.01, -.005, 0, 0, 0]); } });
test('片目用のモーフが組になっていれば、そのまま使う', async () => {
  const s = await open({ moves: { a: [1, 1, 0, 0, 0, 0], b: [0, 0, 0, 1, 1, 0] } }); s.expressions.blink.binds = [{ node: 4, index: 0, weight: 1 }, { node: 4, index: 1, weight: .8 }]; splitBlink(s);
  assert.equal(listMorphs(s.doc.json).length, 2); assert.deepEqual(s.expressions.blinkLeft.binds, [{ node: 4, index: 0, weight: 1 }]); assert.deepEqual(s.expressions.blinkRight.binds, [{ node: 4, index: 1, weight: .8 }]);
});
test('片側しか動かないモーフは断り、何も変えない', async () => { const s = await open({ moves: { eye_blink: [1, 1, 0, 0, 0, 0] } }), before = JSON.stringify(s.doc.json); assert.throws(() => splitBlink(s), /片側しか/); assert.equal(JSON.stringify(s.doc.json), before); assert.deepEqual(s.splits, []); });
test('割り当て済みの片目は変えず、同じモーフは二重に作らない', async () => {
  const s = await open(); s.expressions.blinkLeft.binds = [{ node: 4, index: 0, weight: .3 }]; assert.deepEqual(splitBlink(s), ['blinkRight']); assert.equal(s.expressions.blinkLeft.binds[0].weight, .3); s.expressions.blinkLeft.binds = []; splitBlink(s); assert.equal(listMorphs(s.doc.json).length, 3); assert.equal(s.expressions.blinkLeft.binds[0].index, 1);
});
test('差分ファイルから作り直し、書き出した VRM にも入る', async () => {
  const a = await open(), b = await open(); splitBlink(a); const saved = parseSettings(JSON.stringify(saveSettings(a))); assert.deepEqual(saved.splitMorphs, ['Face/eye_blink']); for (let i = 0; i < 2; i++) applySettings(b, saved); assert.deepEqual(b.warnings, []); assert.deepEqual(saveSettings(b), saveSettings(a)); assert.deepEqual(delta(b.doc, 1), delta(a.doc, 1));
  const out = parseGlb(ab(writeGlb(compose(b)))); assert.deepEqual(out.json.extensions.VRMC_vrm.expressions.preset.blinkLeft.morphTargetBinds, [{ node: 4, index: 1, weight: 1 }]); assert.deepEqual(delta(out, 2), [0, 0, -.005, -.01, -.01, 0]);
  const c = await open({ moves: { other: [1, 0, 0, 0, 0, 0] } }); applySettings(c, saved); assert.match(c.warnings.join(), /モーフ「Face\/eye_blink」/);
});
