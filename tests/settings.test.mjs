import test from 'node:test'; import assert from 'node:assert/strict';
import { BinWriter, writeGlb } from '../src/glb.js'; import { openModel } from '../src/project.js'; import { compose } from '../src/vrm.js'; import { inspectPose, toTPose } from '../src/pose.js';
import { saveSettings, parseSettings, applySettings, settingsName, isSettings, pickSettings } from '../src/settings.js';

const HUMAN = [['Hips', null, [0, 1, 0]], ['Spine', 'Hips', [0, .1, 0]], ['Head', 'Spine', [0, .4, 0]], ...['Left', 'Right'].flatMap(s => { const x = s === 'Left' ? 1 : -1; return [[s + 'Arm', 'Spine', [.15 * x, .3, 0]], [s + 'ForeArm', s + 'Arm', [.2 * x, -.2, 0]], [s + 'Hand', s + 'ForeArm', [.2 * x, -.2, 0]], [s + 'UpLeg', 'Hips', [.1 * x, 0, 0]], [s + 'Leg', s + 'UpLeg', [0, -.45, 0]], [s + 'Foot', s + 'Leg', [0, -.45, 0]]]; })];
const EXTRA = [['Hair1', 'Head', [0, .1, -.1]], ['Hair2', 'Hair1', [0, -.1, 0]], ['HairB1', 'Head', [.05, .1, -.1]], ['HairB2', 'HairB1', [0, -.1, 0]], ['Chin', 'Head', [0, 0, .05]]];
// first は人型より前に置くノード。番号がずれた「作り直したモデル」を作るのに使う
async function open({ first = [], extra = EXTRA, morphs = ['joy', 'odd'], materials = ['skin', 'cloth'] } = {}) {
  const all = [...HUMAN, ...extra], json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], materials: materials.map(name => ({ name })) }, idx = {}, w = new BinWriter(json);
  for (const name of first) json.scenes[0].nodes.push(json.nodes.push({ name }) - 1); for (const [name, p, translation] of all) { idx[name] = json.nodes.push({ name, translation }) - 1; (p ? json.nodes[idx[p]].children ??= [] : json.scenes[0].nodes).push(idx[name]); }
  const n = all.length, J = new Uint16Array(n * 4), W = new Float32Array(n * 4); all.forEach((_, i) => { J[i * 4] = i; W[i * 4] = 1; });
  json.meshes = [{ extras: { targetNames: morphs }, primitives: [{ material: 0, attributes: { POSITION: w.accessor(new Float32Array(n * 3).map((_, i) => i % 5), 'VEC3', { minmax: true }), JOINTS_0: w.accessor(J, 'VEC4'), WEIGHTS_0: w.accessor(W, 'VEC4') }, targets: morphs.map((_, i) => ({ POSITION: w.sparseVec3(n, [i], new Float32Array([0, .1, 0])) })) }] }];
  json.skins = [{ joints: all.map(([k]) => idx[k]) }]; json.scenes[0].nodes.push(json.nodes.push({ name: 'Body', mesh: 0, skin: 0 }) - 1); const u = writeGlb(w.finish()); return openModel('a.glb', u.buffer.slice(u.byteOffset, u.byteOffset + u.length));
}
const id = (s, n) => s.doc.json.nodes.findIndex(x => x.name === n), roundTrip = s => parseSettings(JSON.stringify(saveSettings(s)));
async function edited() {
  const s = await open(); toTPose(s.doc.json, s.map); s.tpose = true; Object.assign(s.meta, { name: '名前', authors: 'A、B', commercialUsage: 'corporation', allowRedistribution: true }); s.map.jaw = id(s, 'Chin'); s.lookAt.type = 'bone'; s.lookAt.vertical = 25; s.lookAt.offset = [.01, .02, .03]; s.lookAt.horizontalInput = 45;
  s.expressions.happy.binds = []; s.expressions.angry = { ...s.expressions.angry, binds: [{ node: id(s, 'Body'), index: 1, weight: .4 }], overrideMouth: 'block' }; s.expressions['ドヤ'] = { ...s.expressions.sad, binds: [{ node: id(s, 'Body'), index: 0, weight: 1 }], custom: true };
  const hair = s.springs.find(g => g.kind === 'hair'); hair.stiffness = 2.5; hair.chains.find(c => c.nodes[0] === id(s, 'HairB1')).on = false; s.springs = s.springs.filter(g => g.kind !== 'other'); s.colliders[0].size = 1.5; s.colliders[1].on = false; Object.assign(s.materials[1], { shading: 'unlit', alphaMode: 'BLEND', file: 'cloth.png' }); Object.assign(s.materials[0].look, { outlineMode: 'worldCoordinates', outlineWidth: .003, rimColor: [.1, .2, .3], glowStrength: 2 }); return s;
}
test('保存した設定を同じモデルに適用すると、編集内容が戻る', async () => {
  const a = await edited(), b = await open(); applySettings(b, roundTrip(a)); assert.deepEqual(b.warnings, []); assert.deepEqual(saveSettings(b), saveSettings(a)); const flat = x => JSON.parse(JSON.stringify(compose(x).json.extensions, (k, v) => typeof v === 'number' ? Math.round(v * 1e6) / 1e6 + 0 : v)); assert.deepEqual(flat(b), flat(a)); assert.ok(Math.max(...Object.values(inspectPose(b.doc.json, b.map).angles)) < .1);
  applySettings(b, roundTrip(a)); assert.deepEqual(saveSettings(b), saveSettings(a)); // もう一度適用しても同じ
});
test('モデルを作り直して番号や並びが変わっても、名前で対応づける', async () => {
  const a = await edited(), b = await open({ first: ['Light', 'Camera'], morphs: ['new', 'odd', 'joy'], materials: ['cloth', 'skin'], extra: [...EXTRA, ['HairNew1', 'Head', [-.05, .1, -.1]], ['HairNew2', 'HairNew1', [0, -.1, 0]]] }); applySettings(b, roundTrip(a)); assert.deepEqual(b.warnings, []);
  assert.equal(b.map.jaw, id(b, 'Chin')); assert.equal(b.map.hips, id(b, 'Hips')); assert.deepEqual(b.expressions.angry.binds, [{ node: id(b, 'Body'), index: 1, weight: .4 }]); assert.equal(b.expressions['ドヤ'].binds[0].index, 2); assert.equal(b.materials[0].shading, 'unlit'); assert.equal(b.materials[1].shading, 'mtoon');
  const on = b.springs.find(g => g.kind === 'hair').chains.filter(c => c.on).map(c => b.doc.json.nodes[c.nodes[0]].name).sort(); assert.deepEqual(on, ['Hair1', 'HairNew1']);
});
test('一部だけ書いた設定は、ほかを自動検出のまま残す', async () => {
  const a = await open(), b = await open(); applySettings(b, parseSettings('\uFEFF{"format":"vssemble","version":1,"meta":{"authors":"山田"},"bones":{"head":null}}'));
  assert.equal(b.meta.authors, '山田'); assert.equal(b.meta.name, a.meta.name); assert.equal(b.meta.modification, 'prohibited'); assert.equal(b.map.head, undefined); assert.equal(b.map.hips, a.map.hips); assert.deepEqual(b.expressions, a.expressions); assert.deepEqual(b.materials, a.materials);
});
test('見つからない名前や不正な値は、使わずに知らせる', async () => {
  const s = await open(), before = saveSettings(s); applySettings(s, { format: 'vssemble', version: 1, meta: { modification: 'なんでも', allowRedistribution: 'yes' }, bones: { hips: 'なし', 尾: 'Hips' }, springs: { hair: { stiffness: -1, dragForce: 9 }, skirt: { on: true } }, materials: { x: {}, skin: 3 }, expressions: { sad: { morphs: [{ morph: 'Body/zzz' }, null] } }, colliders: { head: { size: '1' } } });
  assert.deepEqual(saveSettings(s), before); assert.equal(s.warnings.length, 2); assert.match(s.warnings[0], /ボーン「なし」.*揺れもの「skirt」.*素材「x」/); assert.match(s.warnings[1], /meta\.modification/);
});
test('違う形式を理由付きで断り、ファイル名を見分ける', () => {
  assert.throws(() => parseSettings('{'), /JSONとして読めません/); assert.throws(() => parseSettings('{"a":1}'), /形式が違います/); assert.throws(() => parseSettings('null'), /形式が違います/); assert.throws(() => parseSettings('{"format":"vssemble","version":2}'), /版（2）/);
  assert.equal(settingsName('My.Model.fbx'), 'My.Model.vssemble.json'); assert.ok(isSettings('a.VSSEMBLE.json') && !isSettings('package.json')); assert.ok(isSettings('vssemble.json') && !isSettings('myvssemble.json'));
});
test('モデル名の設定がなければ、同じか上のフォルダの vssemble.json を使う', () => {
  const pick = (model, ...paths) => paths[pickSettings(paths, model)];
  assert.equal(pick('a.FBX', 'vssemble.json', 'A.vssemble.json'), 'A.vssemble.json'); assert.equal(pick('a.fbx', 'b.vssemble.json', 'vssemble.json'), 'vssemble.json'); assert.equal(pick('a.fbx', 'b.vssemble.json'), undefined); assert.equal(pick('a.fbx'), undefined);
  assert.equal(pick('top/x/a.fbx', 'top/vssemble.json', 'top/x/vssemble.json', 'top/y/vssemble.json'), 'top/x/vssemble.json'); assert.equal(pick('top/x/a.fbx', 'top/y/vssemble.json', 'top/vssemble.json'), 'top/vssemble.json');
  assert.equal(pick('top/x/a.fbx', 'top/y/vssemble.json'), undefined); assert.equal(pick('top/xy/a.fbx', 'top/x/vssemble.json'), undefined); // 隣のフォルダのものは使わない
  assert.equal(pick('top/x/a.fbx', 'top/x/vssemble.json', 'top/settings/a.vssemble.json'), 'top/settings/a.vssemble.json');
});
