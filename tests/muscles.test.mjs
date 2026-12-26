import test from 'node:test'; import assert from 'node:assert/strict';
import { MUSCLES, muscleRotation, toDegrees, toRatio } from '../src/muscles.js'; import { BONES } from '../src/humanoid.js'; import { posedWorlds, worldMatrices } from '../src/pose.js'; import * as M from '../src/math.js';

// 長さ 1 の節だけの人型。twisted ではノードに向きを付け、位置は変えない
const SHAPE = { hips: [null, [0, 0, 0]], spine: ['hips', [0, 1, 0]], neck: ['spine', [0, 1, 0]], head: ['neck', [0, 1, 0]], ...Object.fromEntries([['left', 1], ['right', -1]].flatMap(([s, x]) => [['UpperArm', 'spine', [x, 1, 0]], ['LowerArm', 'UpperArm', [x, 0, 0]], ['Hand', 'LowerArm', [x, 0, 0]], ['IndexProximal', 'Hand', [x, 0, 0]], ['UpperLeg', 'hips', [x, 0, 0]], ['LowerLeg', 'UpperLeg', [0, -1, 0]], ['Foot', 'LowerLeg', [0, -1, 0]], ['Toes', 'Foot', [0, 0, 1]]].map(([b, p, t]) => [s + b, [/^(spine|hips)$/.test(p) ? p : s + p, t]]))) };
function pose(values, twisted) {
  const names = Object.keys(SHAPE), json = { scene: 0, scenes: [{ nodes: [0] }], nodes: names.map(name => ({ name, translation: SHAPE[name][1] })) }, q = M.qnorm([.3, .5, -.2, .7]);
  names.forEach((n, i) => { const [p, t] = SHAPE[n]; if (p) (json.nodes[names.indexOf(p)].children ??= []).push(i); if (twisted) { if (p) json.nodes[i].translation = M.dir(M.qmat(M.qinv(q)), t); else json.nodes[i].rotation = q; } });
  const v = new Map(Object.entries(values)), w = posedWorlds(json, new Map(names.map((n, i) => [i, muscleRotation(n, v)]))); return { w, json, at: n => M.position(w[names.indexOf(n)]).map(x => Math.round(x * 1e6) / 1e6 || 0), dir: (a, b) => M.sub(M.position(w[names.indexOf(b)]), M.position(w[names.indexOf(a)])).map(x => Math.round(x * 1e6) / 1e6 || 0) };
}
test('マッスルは 89 個で、あるボーンだけを指し、0° を可動域に含む', () => {
  const all = [...MUSCLES.values()].flat(), names = new Set(BONES.map(b => b.name)); assert.equal(all.length, 89); assert.equal(new Set(all.map(m => m.key)).size, 89); assert.ok([...MUSCLES.keys()].every(k => names.has(k)));
  for (const m of all) { assert.ok(m.min <= 0 && m.max >= 0 && m.min < m.max, m.key); assert.ok(Math.abs(Math.hypot(...m.axis) - 1) < 1e-9); }
});
test('すべて 0° なら初期姿勢のまま', () => { const { w, json } = pose({}, true); assert.deepEqual(w, worldMatrices(json)); });
test('正の値で、名前が示す向きに動く', () => {
  assert.deepEqual(pose({ 'leftUpperArm.abduction': 90 }).dir('leftUpperArm', 'leftHand'), [0, 2, 0]); assert.deepEqual(pose({ 'rightUpperArm.abduction': 90 }).dir('rightUpperArm', 'rightHand'), [0, 2, 0]);
  for (const s of ['left', 'right']) { assert.deepEqual(pose({ [s + 'LowerArm.flexion']: 90 }).dir(s + 'LowerArm', s + 'Hand'), [0, 0, 1]); assert.deepEqual(pose({ [s + 'UpperLeg.flexion']: 90 }).dir(s + 'UpperLeg', s + 'Foot'), [0, 0, 2]); assert.deepEqual(pose({ [s + 'LowerLeg.flexion']: 90 }).dir(s + 'LowerLeg', s + 'Foot'), [0, 0, -1]); assert.deepEqual(pose({ [s + 'IndexProximal.curl']: 90, [s + 'Hand.flexion']: 90 }).dir(s + 'Hand', s + 'IndexProximal'), [0, -1, 0]); }
  assert.deepEqual(pose({ 'neck.flexion': 90 }).dir('neck', 'head'), [0, 0, 1]); assert.deepEqual(pose({ 'neck.lateral': 90 }).dir('neck', 'head'), [1, 0, 0]); assert.deepEqual(pose({ 'leftFoot.dorsiflexion': 90 }).dir('leftFoot', 'leftToes'), [0, 1, 0]);
});
test('軸は親の回転について動き、ノード自身の向きによらない', () => {
  const v = { 'leftUpperArm.abduction': -90, 'leftLowerArm.flexion': 90 }; assert.deepEqual(pose(v).dir('leftUpperArm', 'leftLowerArm'), [0, -1, 0]); assert.deepEqual(pose(v).dir('leftLowerArm', 'leftHand'), [0, 0, 1]);
  const mix = { 'leftUpperArm.abduction': -50, 'leftUpperArm.flexion': 40, 'leftUpperArm.twist': 30, 'leftLowerArm.flexion': 70, 'leftHand.deviation': 10 }, a = pose(mix).at('leftIndexProximal'), b = pose(mix, true).at('leftIndexProximal'); a.forEach((x, k) => assert.ok(Math.abs(x - b[k]) < 1e-5));
});
test('左右に同じ値を入れると鏡像になる', () => {
  const values = {}; for (const m of [...MUSCLES.values()].flat()) if (/^(left|right)/.test(m.key)) values[m.key] = toDegrees(m, m.min ? -.3 : .6) + (/twist|flexion/.test(m.key) ? 5 : 0);
  const p = pose(values); for (const n of Object.keys(SHAPE).filter(n => n.startsWith('left'))) { const [x, y, z] = p.at(n); p.at(n.replace('left', 'right')).forEach((v, k) => assert.ok(Math.abs(v - [-x, y, z][k]) < 1e-5, n)); }
});
test('-1〜1 と度を換算する', () => {
  const [a] = MUSCLES.get('leftUpperArm'), [f] = MUSCLES.get('leftLowerArm'); assert.deepEqual([toDegrees(a, 1), toDegrees(a, -1), toDegrees(a, 0), toDegrees(a, 5), toDegrees(f, -1)], [90, -85, 0, 90, 0]); assert.equal(toRatio(a, -42.5), -.5); assert.equal(toRatio(f, -10), 0); assert.ok(Object.is(toDegrees(f, -1), 0));
});
