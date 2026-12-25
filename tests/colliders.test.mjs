import test from 'node:test'; import assert from 'node:assert/strict';
import { BinWriter, writeGlb } from '../src/glb.js'; import { openModel } from '../src/project.js'; import { compose } from '../src/vrm.js'; import { away } from '../src/colliders.js'; import { SpringSim, STEP } from '../src/spring-sim.js'; import * as M from '../src/math.js';

const BODY = { Hips: [0, 1, 0], Spine: [0, 1.1, 0], Head: [0, 1.5, 0], ...Object.fromEntries(['Left', 'Right'].flatMap(s => { const x = s === 'Left' ? 1 : -1; return [[s + 'Arm', [.15 * x, 1.4, 0]], [s + 'ForeArm', [.4 * x, 1.4, 0]], [s + 'Hand', [.65 * x, 1.4, 0]], [s + 'UpLeg', [.1 * x, 1, 0]], [s + 'Leg', [.1 * x, .55, 0]], [s + 'Foot', [.1 * x, .1, 0]]]; })) };
const PARENT = { Hips: null, Spine: 'Hips', Head: 'Spine', LeftArm: 'Spine', LeftForeArm: 'LeftArm', LeftHand: 'LeftForeArm', LeftUpLeg: 'Hips', LeftLeg: 'LeftUpLeg', LeftFoot: 'LeftLeg', RightArm: 'Spine', RightForeArm: 'RightArm', RightHand: 'RightForeArm', RightUpLeg: 'Hips', RightLeg: 'RightUpLeg', RightFoot: 'RightLeg' };
const ring = (a, b, r) => { const w = M.norm(M.sub(b, a)), u = M.norm(M.cross(w, [0, 0, 1])), v = M.cross(w, u); return [.2, .4, .6, .8].flatMap(t => Array.from({ length: 12 }, (_, i) => a.map((x, k) => x + (b[k] - x) * t + r * (u[k] * Math.cos(i * Math.PI / 6) + v[k] * Math.sin(i * Math.PI / 6))))); };
const ball = (c, r) => Array.from({ length: 200 }, (_, i) => { const y = 1 - 2 * (i + .5) / 200, q = Math.sqrt(1 - y * y), a = i * 2.39996; return [c[0] + r * q * Math.cos(a), c[1] + r * y, c[2] + r * q * Math.sin(a)]; });
// meshes: [[ボーン, 頂点], ...] の配列。位置はすべてモデル空間
async function open(extra, meshes) {
  const pos = { ...BODY, ...Object.fromEntries(extra.map(([n, , p]) => [n, p])) }, parent = { ...PARENT, ...Object.fromEntries(extra.map(([n, p]) => [n, p])) }, names = Object.keys(pos), id = n => names.indexOf(n);
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: names.map(name => ({ name, translation: parent[name] ? M.sub(pos[name], pos[parent[name]]) : pos[name] })), materials: [{ name: 'm' }], meshes: [] }, w = new BinWriter(json);
  names.forEach((n, i) => { if (parent[n]) (json.nodes[id(parent[n])].children ??= []).push(i); }); json.skins = [{ joints: names.map((_, i) => i), inverseBindMatrices: w.accessor(new Float32Array(names.flatMap(n => M.translation(pos[n].map(v => -v)))), 'MAT4') }];
  for (const parts of meshes) { const P = parts.flatMap(([, p]) => p), J = parts.flatMap(([n, p]) => p.map(() => id(n))); json.scenes[0].nodes.push(json.nodes.push({ name: 'mesh', skin: 0, mesh: json.meshes.push({ primitives: [{ material: 0, attributes: { POSITION: w.accessor(new Float32Array(P.flat()), 'VEC3', { minmax: true }), JOINTS_0: w.accessor(new Uint16Array(J.flatMap(j => [j, 0, 0, 0])), 'VEC4'), WEIGHTS_0: w.accessor(new Float32Array(J.flatMap(() => [1, 0, 0, 0])), 'VEC4') } }] }) - 1 }) - 1); }
  const u = writeGlb(w.finish()), s = await openModel('a.glb', u.buffer.slice(u.byteOffset, u.byteOffset + u.length)); s.meta.authors = 'A'; return s;
}
const SKIN = [['Head', ball([0, 1.62, 0], .1)], ['Spine', ring(BODY.Spine, BODY.Head, .12)], ['LeftArm', ring(BODY.LeftArm, BODY.LeftForeArm, .04)], ['LeftUpLeg', ring(BODY.LeftUpLeg, BODY.LeftLeg, .07)], ['RightUpLeg', ring(BODY.RightUpLeg, BODY.RightLeg, .07)]];
const HAIR = [['Hair1', 'Head', [0, 1.7, -.2]], ['Hair2', 'Hair1', [0, 1.5, -.22]], ['Hair3', 'Hair2', [0, 1.3, -.24]]], HAIR_MESH = [['Head', ball([0, 1.62, 0], .3)], ['Hair1', ring([0, 1.7, -.2], [0, 1.5, -.22], .03)], ['Hair2', ring([0, 1.5, -.22], [0, 1.3, -.24], .03)], ['Hair3', ring([0, 1.3, -.24], [0, 1.2, -.24], .03)]];
const shape = (s, part, bone) => s.colliders.find(p => p.part === part).shapes.find(x => x.bone === bone), near = (a, b, e) => assert.ok(Math.abs(a - b) < e, `${a} と ${b}`);

test('体の太さを頂点から見積もり、髪のメッシュには影響されない', async () => {
  const s = await open(HAIR, [SKIN, HAIR_MESH]), head = shape(s, 'head', 'head'); near(head.radius, .1, .015); near(head.offset[1], .12, .01); near(shape(s, 'torso', 'spine').radius, .12, .005); near(shape(s, 'arms', 'leftUpperArm').radius, .04, .003); near(shape(s, 'legs', 'leftUpperLeg').radius, .07, .003);
  near(shape(s, 'legs', 'leftUpperLeg').tail[1], -.45, 1e-6); assert.ok(shape(s, 'legs', 'leftLowerLeg').radius > .02); // 頂点がなければ標準の太さ
});
test('初期姿勢の揺れものに触れないよう細くする', async () => {
  const s = await open([['Hair1', 'Head', [0, 1.7, -.05]], ['Hair2', 'Hair1', [0, 1.62, -.105]]], [SKIN, [['Hair1', ball([0, 1.7, -.05], .02)], ['Hair2', ball([0, 1.62, -.105], .02)]]]), h = shape(s, 'head', 'head'), w = M.point(M.translation(BODY.Head), h.offset);
  const d = away([0, 1.62, -.105], w).distance; assert.ok(h.radius + .02 <= d + 1e-6 && h.radius < .09, String(h.radius));
});
test('使われている部位だけを colliderGroups に出力する', async () => {
  const s = await open(HAIR, [SKIN, HAIR_MESH]), ext = () => compose(s).json.extensions.VRMC_springBone; let e = ext(); const names = () => e.springs[0].colliderGroups?.map(i => e.colliderGroups[i].name);
  assert.deepEqual(names(), ['頭', '胴', '腕']); for (const g of e.colliderGroups) for (const c of g.colliders) assert.ok(e.colliders[c]); for (const { node, shape: x } of e.colliders) { assert.ok(node >= 0); assert.equal(Object.keys(x).length, 1); } assert.equal(e.springs[0].joints[0].hitRadius, .02);
  s.colliders.find(p => p.part === 'torso').on = false; s.colliders[0].size = 2; e = ext(); assert.deepEqual(names(), ['頭', '腕']); near(e.colliders[0].shape.sphere.radius, shape(s, 'head', 'head').radius * 2, 1e-9);
  s.springs[0].collide = false; e = ext(); assert.equal(names(), undefined); assert.ok(!('colliders' in e) && !('colliderGroups' in e));
});
test('プレビューの揺れは、当たり判定の内側に入らない', async () => {
  const s = await open([['Skirt1', 'Hips', [.1, 1, .12]], ['Skirt2', 'Skirt1', [.1, .8, .14]], ['Skirt3', 'Skirt2', [.1, .6, .16]]], [SKIN, [['Skirt1', ball([.1, 1, .12], .02)], ['Skirt2', ball([.1, .8, .14], .02)], ['Skirt3', ball([.1, .6, .16], .02)]]]);
  Object.assign(s.springs[0], { stiffness: 0, dragForce: .2 }); const run = on => {
    s.springs[0].collide = on; const { json } = compose(s), sim = new SpringSim(json), j = json.extensions.VRMC_springBone.springs[0].joints; for (const x of sim.joints.values()) Object.assign(x, { gravityDir: [0, 0, -1], gravityPower: 1 }); // 脚の側へ押す
    const all = m => { const w = [], walk = (i, p) => { const r = M.mul(p, M.nodeMatrix(json.nodes[i])); w[i] = m ? m.apply(i, r, STEP) : r; json.nodes[i].children?.forEach(c => walk(c, w[i])); }; json.scenes[0].nodes.forEach(i => walk(i, M.ident())); return w; };
    let low = 9; for (let i = 0; i < 240; i++) { sim.place(all()); const w = all(sim); for (const x of j.slice(1)) low = Math.min(low, away(M.position(w[x.node]), BODY.LeftUpLeg, BODY.LeftLeg).distance); } return low;
  };
  const r = shape(s, 'legs', 'leftUpperLeg').radius + .02; assert.ok(run(false) < r * .7); assert.ok(run(true) > r - .003, String(run(true)));
});
