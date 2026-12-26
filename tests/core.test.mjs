import test from 'node:test'; import assert from 'node:assert/strict';
import { triangulate } from '../src/fbx-to-gltf.js'; import { parseFbx } from '../src/fbx.js';
import { BinWriter, parseGlb, writeGlb, readAccessor } from '../src/glb.js';
import { autoMap, checkHumanoid } from '../src/humanoid.js'; import { toTPose, inspectPose, turnAround } from '../src/pose.js';
import { listMorphs, morphBinds } from '../src/expressions.js'; import { openModel } from '../src/project.js'; import { buildVrm, check } from '../src/vrm.js';

// 名前の付け方だけを変えられる最小の人型
const SHAPE = [['hips', null, [0, 1, 0]], ['spine', 'hips', [0, .1, 0]], ['head', 'spine', [0, .4, 0]], ...['l', 'r'].flatMap(s => { const x = s === 'l' ? 1 : -1; return [[s + 'ua', 'spine', [.15 * x, .3, 0]], [s + 'la', s + 'ua', [.25 * x, 0, 0]], [s + 'h', s + 'la', [.25 * x, 0, 0]], [s + 'ul', 'hips', [.1 * x, 0, 0]], [s + 'll', s + 'ul', [0, -.45, 0]], [s + 'f', s + 'll', [0, -.45, 0]]]; })];
function human(names) {
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [], meshes: [], materials: [{ name: 'm' }] }, idx = {};
  for (const [k, p, t] of SHAPE) { idx[k] = json.nodes.push({ name: names[k], translation: t }) - 1; if (p) (json.nodes[idx[p]].children ??= []).push(idx[k]); }
  const w = new BinWriter(json), P = new Float32Array([.05, 1.5, 0, .1, 1.5, 0, .05, 1.6, 0]);
  const attributes = { POSITION: w.accessor(P, 'VEC3', { minmax: true }), JOINTS_0: w.accessor(new Uint16Array(12), 'VEC4'), WEIGHTS_0: w.accessor(new Float32Array([1,0,0,0,1,0,0,0,1,0,0,0]), 'VEC4') };
  json.meshes.push({ primitives: [{ attributes, indices: w.accessor(new Uint16Array([0, 1, 2]), 'SCALAR'), material: 0, targets: [{ POSITION: w.sparseVec3(3, [2], new Float32Array([0, -.1, 0])) }] }], extras: { targetNames: ['Eye_Wink'] } });
  json.skins = [{ joints: SHAPE.map((_, i) => i) }]; json.scenes[0].nodes.push(json.nodes.push({ name: 'Body', mesh: 0, skin: 0 }) - 1);
  return w.finish();
}
const NAMES = {
  blender: ['Hips', 'Spine', 'Head', 'upper_arm.L', 'lower_arm.L', 'hand.L', 'upper_leg.L', 'lower_leg.L', 'foot.L', 'upper_arm.R', 'lower_arm.R', 'hand.R', 'upper_leg.R', 'lower_leg.R', 'foot.R'],
  mixamo: ['Hips', 'Spine', 'Head', 'LeftArm', 'LeftForeArm', 'LeftHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightArm', 'RightForeArm', 'RightHand', 'RightUpLeg', 'RightLeg', 'RightFoot'].map(n => 'mixamorig:' + n),
  humanik: ['Hips', 'Spine', 'Head', 'LeftArm', 'LeftForeArm', 'LeftHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightArm', 'RightForeArm', 'RightHand', 'RightUpLeg', 'RightLeg', 'RightFoot'].map(n => 'Character1_' + n),
  vrchat: ['Hips', 'Spine', 'Head', 'Left arm', 'Left elbow', 'Left wrist', 'Left leg', 'Left knee', 'Left ankle', 'Right arm', 'Right elbow', 'Right wrist', 'Right leg', 'Right knee', 'Right ankle'],
  vroid: ['J_Bip_C_Hips', 'J_Bip_C_Spine', 'J_Bip_C_Head', 'J_Bip_L_UpperArm', 'J_Bip_L_LowerArm', 'J_Bip_L_Hand', 'J_Bip_L_UpperLeg', 'J_Bip_L_LowerLeg', 'J_Bip_L_Foot', 'J_Bip_R_UpperArm', 'J_Bip_R_LowerArm', 'J_Bip_R_Hand', 'J_Bip_R_UpperLeg', 'J_Bip_R_LowerLeg', 'J_Bip_R_Foot'],
};
const model = k => human(Object.fromEntries(SHAPE.map(([s], i) => [s, NAMES[k][i]])));
const ab = u => u.buffer.slice(u.byteOffset, u.byteOffset + u.length);

for (const k of Object.keys(NAMES)) test(`必須ボーンを自動で割り当てる: ${k}`, () => { const { json } = model(k), map = autoMap(json); assert.deepEqual(checkHumanoid(json, map), []); assert.equal(json.nodes[map.leftLowerLeg].name, NAMES[k][7]); assert.equal(json.nodes[map.rightUpperArm].name, NAMES[k][9]); });
test('Aポーズと後ろ向きをTポーズ・正面に直す', () => {
  const { json } = model('blender'), map = autoMap(json), a = -Math.PI / 8;
  json.nodes[map.leftUpperArm].rotation = [0, 0, Math.sin(a), Math.cos(a)]; json.nodes[map.rightUpperArm].rotation = [0, 0, -Math.sin(a), Math.cos(a)]; turnAround(json);
  const before = inspectPose(json, map); assert.ok(before.backward && Math.abs(before.angles.leftUpperArm - 45) < .01);
  toTPose(json, map); const after = inspectPose(json, map); assert.equal(after.backward, false); for (const v of Object.values(after.angles)) assert.ok(v < .1, String(v));
});
test('凹んだ四角形でも面積が保たれる', () => { const p = [[0, 0, 0], [2, 0, 0], [.5, .5, 0], [0, 2, 0]]; const area = triangulate(p).reduce((s, [a, b, c]) => s + ((p[b][0]-p[a][0])*(p[c][1]-p[a][1]) - (p[b][1]-p[a][1])*(p[c][0]-p[a][0])) / 2, 0); assert.ok(Math.abs(area - 1) < 1e-9); });
test('GLBからVRMを書き出し、読み直しても内容が保たれる', async () => {
  const s = await openModel('a.glb', ab(writeGlb(model('mixamo')))); assert.throws(() => buildVrm(s), /作者名/); s.meta.authors = 'A、B';
  assert.deepEqual(check(s).errors, []); assert.equal(s.expressions.blinkLeft.binds.length, 1);
  const d = parseGlb(ab(buildVrm(s))), v = d.json.extensions.VRMC_vrm; assert.equal(v.specVersion, '1.0'); assert.deepEqual(v.meta.authors, ['A', 'B']); assert.equal(Object.keys(v.humanoid.humanBones).length, 15); assert.deepEqual(v.expressions.preset.blinkLeft.morphTargetBinds, [{ node: 15, index: 0, weight: 1 }]);
  const m = readAccessor(d, d.json.meshes[0].primitives[0].targets[0].POSITION); assert.ok(Math.abs(m[7] + .1) < 1e-6 && m[0] === 0);
});
test('壊れたファイルや未対応形式を理由付きで断る', async () => {
  await assert.rejects(parseFbx(new TextEncoder().encode('; FBX 7.4.0 project file\n----------------').buffer), /ASCII/);
  await assert.rejects(parseFbx(new ArrayBuffer(100)), /認識できません/); assert.throws(() => parseGlb(new ArrayBuffer(100)), /認識できません/);
});
test('モーフの確認用の値は、初期ウェイトとの差にする', () => {
  const { json } = model('blender'); json.meshes[0].weights = [.25]; const [m] = listMorphs(json); assert.equal(m.initial, .25); assert.equal(m.name, 'Eye_Wink');
  assert.deepEqual(morphBinds(new Map([[m, 1]])), [{ node: m.node, index: 0, weight: .75 }]); assert.deepEqual(morphBinds(new Map([[m, 0]])), [{ node: m.node, index: 0, weight: -.25 }]); assert.deepEqual(morphBinds(new Map([[m, .25]])), []);
  delete json.meshes[0].weights; assert.equal(listMorphs(json)[0].initial, 0);
});
