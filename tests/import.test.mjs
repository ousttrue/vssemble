import test from 'node:test'; import assert from 'node:assert/strict';
import { BinWriter, parseGlb, writeGlb } from '../src/glb.js'; import { openModel } from '../src/project.js'; import { buildVrm, compose, check } from '../src/vrm.js'; import { setParam } from '../src/springs.js'; import { SpringSim } from '../src/spring-sim.js';

const ab = u => u.buffer.slice(u.byteOffset, u.byteOffset + u.length);
// 画面で編集できない項目も含む VRM 1.0。変更は edit(json) で加える
const NODES = [['Hips', null, [0, 1, 0]], ['Spine', 0, [0, .1, 0]], ['Head', 1, [0, .4, 0]], ['LA', 1, [.15, .3, 0]], ['LF', 3, [.25, 0, 0]], ['LH', 4, [.25, 0, 0]], ['RA', 1, [-.15, .3, 0]], ['RF', 6, [-.25, 0, 0]], ['RH', 7, [-.25, 0, 0]], ['LU', 0, [.1, 0, 0]], ['LL', 9, [0, -.45, 0]], ['LT', 10, [0, -.45, 0]], ['RU', 0, [-.1, 0, 0]], ['RL', 12, [0, -.45, 0]], ['RT', 13, [0, -.45, 0]], ['tuft_a', 2, [0, .1, -.1]], ['tuft_b', 15, [0, -.1, 0]], ['tuft_c', 16, [0, -.1, 0]], ['cord_a', 0, [0, 0, .1]], ['cord_b', 18, [0, -.1, 0]]];
const BONE = ['hips', 'spine', 'head', 'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand', 'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot'];
const range = (a, b) => ({ inputMaxValue: a, outputScale: b });
function vrm(edit = () => {}) {
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 20] }], nodes: NODES.map(([name, , translation]) => ({ name, translation })) }, w = new BinWriter(json);
  NODES.forEach(([, p], i) => { if (p !== null) (json.nodes[p].children ??= []).push(i); }); json.nodes.push({ name: 'Body', mesh: 0, skin: 0 }); json.nodes[5].extensions = { VRMC_node_constraint: { specVersion: '1.0', constraint: { rotation: { source: 4, weight: .5 } } } };
  json.images = ['a', 'b'].map(name => ({ name, mimeType: 'image/png', bufferView: w.view(new Uint8Array([0x89, 0x50, 0x4e, 0x47])) })); json.textures = [{ source: 0 }];
  json.materials = [{ name: 'skin', doubleSided: false, alphaMode: 'MASK', alphaCutoff: .3, pbrMetallicRoughness: { baseColorFactor: [.8, .8, .8, 1], baseColorTexture: { index: 0 } }, extensions: { KHR_materials_unlit: {}, VRMC_materials_mtoon: { specVersion: '1.0', shadeColorFactor: [.4, .2, .2], shadeMultiplyTexture: { index: 0 }, outlineWidthMode: 'worldCoordinates', outlineWidthFactor: .002, outlineColorFactor: [.1, 0, 0], renderQueueOffsetNumber: 2 } } }, { name: 'metal', doubleSided: false, pbrMetallicRoughness: { metallicFactor: 1 } }];
  json.meshes = [{ extras: { targetNames: ['joy'] }, primitives: [{ material: 0, attributes: { POSITION: w.accessor(new Float32Array([0, 1, 0, .1, 1, 0, 0, 1.1, 0]), 'VEC3', { minmax: true }), JOINTS_0: w.accessor(new Uint16Array([15, 0, 0, 0, 16, 0, 0, 0, 17, 0, 0, 0]), 'VEC4'), WEIGHTS_0: w.accessor(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 'VEC4') }, targets: [{ POSITION: w.sparseVec3(3, [1], new Float32Array([0, .1, 0])) }] }] }]; json.skins = [{ joints: NODES.map((_, i) => i) }];
  json.extensionsUsed = ['KHR_materials_unlit', 'VRMC_vrm', 'VRMC_springBone', 'VRMC_materials_mtoon', 'VRMC_node_constraint', 'VRMC_springBone_extended_collider'];
  const flags = { overrideBlink: 'none', overrideLookAt: 'none', overrideMouth: 'none' };
  json.extensions = {
    VRMC_vrm: { specVersion: '1.0', meta: { name: '元の名前', version: '2.1', authors: ['Foo, Inc.', '山田'], references: ['https://example.com/a,b'], contactInformation: 'x', thumbnailImage: 1, licenseUrl: 'https://vrm.dev/licenses/1.0/', avatarPermission: 'everyone', commercialUsage: 'corporation', creditNotation: 'unnecessary', modification: 'allowModification', allowRedistribution: true, allowExcessivelyViolentUsage: false, allowExcessivelySexualUsage: false, allowPoliticalOrReligiousUsage: true, allowAntisocialOrHateUsage: false },
      humanoid: { humanBones: Object.fromEntries(BONE.map((b, node) => [b, { node }])) }, firstPerson: { meshAnnotations: [{ node: 20, type: 'thirdPersonOnly' }] },
      lookAt: { offsetFromHeadBone: [0, .07, .02], type: 'bone', rangeMapHorizontalInner: range(80, 7), rangeMapHorizontalOuter: range(90, 12), rangeMapVerticalDown: range(60, 9), rangeMapVerticalUp: range(90, 8) },
      expressions: { preset: { happy: { morphTargetBinds: [{ node: 20, index: 0, weight: .7 }], isBinary: true, ...flags, overrideBlink: 'blend' }, angry: { materialColorBinds: [{ material: 0, type: 'color', targetValue: [1, 0, 0, 1] }], isBinary: false, ...flags } }, custom: { ウインク風: { morphTargetBinds: [{ node: 20, index: 0, weight: 1 }], isBinary: false, ...flags } } } },
    VRMC_springBone: { specVersion: '1.0',
      colliders: [{ node: 2, shape: { sphere: { offset: [0, .1, 0], radius: .1 } } }, { node: 1, shape: { capsule: { offset: [0, 0, 0], radius: .08, tail: [0, .3, 0] } }, extensions: { VRMC_springBone_extended_collider: { specVersion: '1.0', shape: { plane: { offset: [0, 0, 0], normal: [0, 0, 1] } } } } }],
      colliderGroups: [{ name: 'A', colliders: [0, 1] }, { colliders: [1] }],
      springs: [{ name: '前髪', joints: [{ node: 15, hitRadius: .01, stiffness: 1.5, gravityPower: .2, gravityDir: [0, -1, 0], dragForce: .3 }, { node: 16, hitRadius: .02, stiffness: .7, gravityPower: .4, gravityDir: [1, 0, 0], dragForce: .6 }, { node: 17 }], colliderGroups: [0, 1], center: 0 }, { joints: [{ node: 18, hitRadius: 0, stiffness: 1, gravityPower: 0, gravityDir: [0, -1, 0], dragForce: .5 }, { node: 19 }] }] },
  };
  edit(json); return ab(writeGlb(w.finish()));
}
const ext = s => { const { json } = parseGlb(ab(buildVrm(s))); return { json, vrm: json.extensions.VRMC_vrm, sb: json.extensions.VRMC_springBone, mt: json.materials[0].extensions.VRMC_materials_mtoon }; };

test('VRM 1.0 を開いてそのまま書き出すと、設定が変わらない', async () => {
  const src = parseGlb(vrm()).json, s = await openModel('b.vrm', vrm()); assert.deepEqual(check(s).errors, []); assert.deepEqual(s.warnings, []); assert.equal(s.info.format, 'VRM 1.0');
  const { json } = ext(s); assert.deepEqual(json.extensions, src.extensions); assert.deepEqual(json.materials, src.materials); assert.deepEqual(json.nodes, src.nodes); assert.deepEqual([...json.extensionsUsed].sort(), [...src.extensionsUsed].sort()); assert.equal(json.images.length, 2);
  const again = await openModel('c.vrm', ab(buildVrm(s))); assert.deepEqual(ext(again).json, json); // 何度書き出しても同じ
});
test('変えた項目だけが上書きされる', async () => {
  const s = await openModel('b.vrm', vrm()); s.meta.authors = 'A、B'; s.lookAt.vertical = 20; s.materials[0].shade = .25; setParam(s.springs.find(g => g.kind === 'hair'), 'stiffness', 3); s.colliders[0].size = 2; s.materials[0].bytes = new Uint8Array([0xff, 0xd8, 0, 0]);
  const { vrm: v, sb, mt, json } = ext(s); assert.deepEqual(v.meta.authors, ['A', 'B']); assert.deepEqual(v.meta.references, ['https://example.com/a,b']);
  assert.deepEqual(v.lookAt.rangeMapHorizontalInner, range(80, 7)); assert.deepEqual(v.lookAt.rangeMapVerticalUp, range(90, 20)); assert.ok(mt.shadeColorFactor.every(x => Math.abs(x - .2) < 1e-9)); assert.equal(mt.outlineWidthFactor, .002); assert.equal(mt.shadeMultiplyTexture.index, json.materials[0].pbrMetallicRoughness.baseColorTexture.index); assert.equal(mt.shadeMultiplyTexture.index, 1);
  const j = sb.springs[0].joints; assert.deepEqual(j.map(x => x.stiffness), [3, 3, undefined]); assert.deepEqual(j.map(x => x.gravityPower), [.2, .4, undefined]);
  assert.equal(sb.colliders.length, 3); assert.deepEqual(sb.springs[0].colliderGroups.map(g => sb.colliderGroups[g].colliders.map(c => (sb.colliders[c].shape.capsule ?? sb.colliders[c].shape.sphere).radius)), [[.2, .16], [.08]]); // 共有されていても、変えたグループだけ太くなる
});
test('利用条件の欠けた項目は最も厳しい設定にし、改変禁止なら知らせる', async () => {
  const s = await openModel('b.vrm', vrm(j => { const m = j.extensions.VRMC_vrm.meta; delete m.modification; delete m.allowRedistribution; m.commercialUsage = '?'; }));
  assert.deepEqual([s.meta.modification, s.meta.allowRedistribution, s.meta.commercialUsage, s.meta.avatarPermission], ['prohibited', false, 'personalNonProfit', 'everyone']); assert.ok(s.warnings.some(w => /改変が禁止/.test(w)));
});
test('壊れた参照を除き、残りの設定を引き継ぐ', async () => {
  const s = await openModel('b.vrm', vrm(j => { const v = j.extensions.VRMC_vrm, b = j.extensions.VRMC_springBone; v.expressions.preset.happy.morphTargetBinds.push({ node: 99, index: 0 }, { node: 20, index: 5 }); v.meta.thumbnailImage = 9; b.springs[1].joints[1].node = 2; b.springs[0].colliderGroups.push(7); b.colliders[0].node = 99; }));
  assert.equal(s.warnings.length, 2); const { vrm: v, sb } = ext(s); assert.equal(v.expressions.preset.happy.morphTargetBinds.length, 1); assert.equal(v.meta.thumbnailImage, undefined); assert.equal(sb.springs.length, 1); assert.equal(sb.colliders.length, 1); assert.deepEqual(sb.springs[0].colliderGroups, [0, 1]); new SpringSim(compose(s).json);
});
test('揺れもののない VRM に、勝手に足さない', async () => { const s = await openModel('b.vrm', vrm(j => { delete j.extensions.VRMC_springBone; })); assert.ok(s.springs.length > 0); assert.equal(ext(s).sb, undefined); });
