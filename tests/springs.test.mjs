import test from 'node:test'; import assert from 'node:assert/strict';
import { BinWriter, parseGlb, writeGlb } from '../src/glb.js'; import { openModel } from '../src/project.js'; import { buildVrm, check, compose } from '../src/vrm.js'; import { worldMatrices } from '../src/pose.js'; import { SpringSim, STEP, turnAngle } from '../src/spring-sim.js'; import * as M from '../src/math.js';

// [名前, 親, 位置, ウェイトの有無]。人型に、髪・スカート・補助ノードなどを付けたもの
const HUMAN = [['Hips', null, [0, 1, 0]], ['Spine', 'Hips', [0, .1, 0]], ['Head', 'Spine', [0, .4, 0]], ...['Left', 'Right'].flatMap(s => { const x = s === 'Left' ? 1 : -1; return [[s + 'Arm', 'Spine', [.15 * x, .3, 0]], [s + 'ForeArm', s + 'Arm', [.25 * x, 0, 0]], [s + 'Hand', s + 'ForeArm', [.25 * x, 0, 0]], [s + 'UpLeg', 'Hips', [.1 * x, 0, 0]], [s + 'Leg', s + 'UpLeg', [0, -.45, 0]], [s + 'Foot', s + 'Leg', [0, -.45, 0]]]; })];
function glb(extra) {
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [], materials: [{ name: 'm' }] }, idx = {}, weighted = [];
  for (const [name, p, t, w = true] of [...HUMAN, ...extra]) { idx[name] = json.nodes.push({ name, translation: t }) - 1; if (p) (json.nodes[idx[p]].children ??= []).push(idx[name]); if (w) weighted.push(idx[name]); }
  const n = weighted.length * 3, w = new BinWriter(json), J = new Uint16Array(n * 4), W = new Float32Array(n * 4); for (let i = 0; i < n; i++) { J[i * 4] = weighted[i / 3 | 0]; W[i * 4] = 1; }
  const attributes = { POSITION: w.accessor(new Float32Array(n * 3).map((_, i) => i % 7), 'VEC3', { minmax: true }), JOINTS_0: w.accessor(J, 'VEC4'), WEIGHTS_0: w.accessor(W, 'VEC4') };
  json.meshes = [{ primitives: [{ attributes, material: 0 }] }]; json.skins = [{ joints: json.nodes.map((_, i) => i) }]; json.scenes[0].nodes.push(json.nodes.push({ name: 'Body', mesh: 0, skin: 0 }) - 1);
  const u = writeGlb(w.finish()); return u.buffer.slice(u.byteOffset, u.byteOffset + u.length);
}
const open = async extra => { const s = await openModel('a.glb', glb(extra)); s.meta.authors = 'A'; return s; };
const named = s => Object.fromEntries(s.springs.map(g => [g.kind, g.chains.map(c => c.nodes.map(i => s.doc.json.nodes[i].name).join('>'))]));
const HAIR = [['HairRoot', 'Head', [0, .1, 0], false], ['Ponytail1', 'HairRoot', [0, 0, -.1]], ['Ponytail2', 'Ponytail1', [0, -.1, 0]], ['Ponytail2_end', 'Ponytail2', [0, -.1, 0], false], ['Bangs1', 'HairRoot', [0, 0, .1]], ['Bangs2', 'Bangs1', [0, -.05, 0]]];

test('揺れるノードを種類ごとに検出し、束ね役・補助ノード・ウェイトのない枝を除く', async () => {
  const s = await open([...HAIR, ['Skirt_L1', 'Hips', [.1, 0, 0]], ['Skirt_L2', 'Skirt_L1', [0, -.2, 0]], ['LeftArmTwist', 'LeftArm', [.1, 0, 0]], ['CatTail', 'Hips', [0, 0, -.1]], ['LeftEar', 'Head', [.1, .1, 0]], ['Gear', 'Spine', [0, 0, -.1]], ['HairDummy', 'Head', [0, .2, 0], false]]);
  assert.deepEqual(named(s), { skirt: ['Skirt_L1>Skirt_L2'], hair: ['Ponytail1>Ponytail2>Ponytail2_end', 'Bangs1>Bangs2'], ear: ['LeftEar'], tail: ['CatTail'], other: ['Gear'] });
  assert.equal(s.springs.find(g => g.kind === 'other').on, false); assert.deepEqual(check(s).errors, []);
});
test('途中の枝は別の列にし、同じノードを重複させない', async () => {
  const s = await open([['Hair1', 'Head', [0, 0, -.1]], ['Hair2', 'Hair1', [0, -.1, 0]], ['Hair3', 'Hair2', [0, -.1, 0]], ['Hair4', 'Hair3', [0, -.1, 0]], ['HairSide', 'Hair2', [.1, 0, 0]]]);
  assert.deepEqual(named(s).hair.sort(), ['Hair1>Hair2>Hair3>Hair4', 'HairSide']); const all = s.springs.flatMap(g => g.chains.flatMap(c => c.nodes)); assert.equal(new Set(all).size, all.length);
});
test('VRMC_springBone を仕様どおりに書き出す', async () => {
  const s = await open(HAIR), before = structuredClone(s.doc.json), u = buildVrm(s), { json } = parseGlb(u.buffer.slice(u.byteOffset, u.byteOffset + u.length)), sb = json.extensions.VRMC_springBone;
  assert.deepEqual(s.doc.json, before); assert.ok(json.extensionsUsed.includes('VRMC_springBone')); assert.equal(sb.specVersion, '1.0'); assert.equal(sb.springs.length, 2);
  const parent = new Map(json.nodes.flatMap((n, i) => (n.children ?? []).map(c => [c, i]))), w = worldMatrices(json), seen = new Set();
  for (const { joints, colliderGroups } of sb.springs) {
    assert.deepEqual(colliderGroups.map(i => sb.colliderGroups[i].name), ["頭", "胴", "腕"]); assert.ok(joints.length >= 2); assert.deepEqual(Object.keys(joints.at(-1)), ['node']);
    joints.forEach(({ node }, i) => { assert.ok(!seen.has(node)); seen.add(node); if (!i) return; let a = parent.get(node); while (a !== undefined && a !== joints[i - 1].node) a = parent.get(a); assert.equal(a, joints[i - 1].node); });
    for (const j of joints.slice(0, -1)) assert.deepEqual([j.stiffness, j.gravityPower, j.gravityDir, j.dragForce], [1, .05, [0, -1, 0], .4]);
  }
  const names = sb.springs.map(x => x.joints.map(j => json.nodes[j.node].name)); assert.deepEqual(names, [['Ponytail1', 'Ponytail2', 'Ponytail2_end'], ['Bangs1', 'Bangs2', 'Bangs2_end']]);
  const [a, b] = sb.springs[1].joints.slice(1).map(j => w[j.node]); assert.ok(Math.abs(a[13] - b[13] - .07) < 1e-6 && Math.abs(a[12] - b[12]) < 1e-6); // 揺れの向きに 7cm
});
test('重なったノードを飛ばし、外した揺れものは書き出さない', async () => {
  const s = await open([['Hair1', 'Head', [0, 0, -.1]], ['Hair2', 'Hair1', [0, 0, 0]], ['Hair3', 'Hair2', [0, -.1, 0]]]), j = compose(s).json;
  assert.deepEqual(j.extensions.VRMC_springBone.springs[0].joints.map(x => j.nodes[x.node].name), ['Hair1', 'Hair3', 'Hair3_end']);
  s.springs[0].chains[0].on = false; const off = compose(s).json; assert.equal(off.extensions.VRMC_springBone, undefined); assert.ok(!off.extensionsUsed.includes('VRMC_springBone')); assert.equal(off.nodes.length, s.doc.json.nodes.length);
});
test('人型に割り当てたノードを揺らそうとしたら断る', async () => {
  const s = await open([['Hair1', 'Head', [0, .1, 0]]]); s.map.jaw = s.springs[0].chains[0].nodes[0];
  assert.throws(() => buildVrm(s), /^Error: 揺れもの「髪」.*Hair1/); s.springs[0].on = false; assert.deepEqual(check(s).errors, []);
});

// 親から順に揺れを計算し、ワールド行列を返す
function pose(json, sim, yaw, dt) { const w = [], walk = (i, p) => { w[i] = sim.apply(i, M.mul(p, M.nodeMatrix(json.nodes[i])), dt); json.nodes[i].children?.forEach(c => walk(c, w[i])); }; json.scenes[0].nodes.forEach(i => walk(i, M.qmat([0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]))); return w; }
const gap = (a, b) => Math.max(...a.map((m, i) => Math.hypot(...M.sub(M.position(m), M.position(b[i])))));
test('プレビューの揺れ：回すと遅れて動き、止めると元の形に収まる', async () => {
  const s = await open(HAIR), set = p => { Object.assign(s.springs[0], p); return compose(s).json; }, json = set({ stiffness: 1, gravityPower: 0, dragForce: .4 }), rest = y => pose(json, new SpringSim({ nodes: json.nodes }), y, 0);
  let sim = new SpringSim(json); for (let i = 0; i < 60; i++) pose(json, sim, 0, STEP); assert.ok(gap(pose(json, sim, 0, 0), rest(0)) < 1e-6); // 静止中は動かない
  let far = 0; for (let i = 1; i <= 36; i++) { const w = pose(json, sim, i / 36, STEP); far = Math.max(far, gap(w, rest(i / 36))); for (const { joints } of json.extensions.VRMC_springBone.springs) joints.slice(1).forEach((j, k) => { const d = m => Math.hypot(...M.sub(M.position(m[j.node]), M.position(m[joints[k].node]))); assert.ok(Math.abs(d(w) - d(rest(0))) < 1e-6); }); } // 長さは変わらない
  assert.ok(far > .005, String(far)); const kept = new SpringSim(json, sim); assert.ok(gap(pose(json, kept, 1, 0), pose(json, sim, 1, 0)) < 1e-9); // 設定を変えても状態を引き継ぐ
  for (let i = 0; i < 600; i++) pose(json, sim, 1, STEP); assert.ok(gap(pose(json, sim, 1, 0), rest(1)) < 1e-3);
  const heavy = set({ gravityPower: 2 }); sim = new SpringSim(heavy); let w; for (let i = 0; i < 300; i++) w = pose(heavy, sim, 0, STEP); const tip = heavy.nodes.findIndex(n => n.name === 'Bangs1'); assert.ok(M.position(w[tip + 1])[1] <= M.position(rest(0)[tip + 1])[1] + 1e-9); assert.ok(w.flat().every(Number.isFinite));
});
test('左右の回転は途切れず、右と左の両方で止まる', () => { let p = 0; for (let i = 1; i < 600; i++) { const a = turnAngle(i * STEP); assert.ok(Math.abs(a - p) < .1); p = a; } assert.ok(turnAngle(1.5) > .8 && turnAngle(3.1) < -.8 && turnAngle(1.2) === turnAngle(1.5)); });
