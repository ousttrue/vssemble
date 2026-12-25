import test from 'node:test'; import assert from 'node:assert/strict';
import { BinWriter, parseGlb, readAccessor, writeGlb } from '../src/glb.js'; import { openModel } from '../src/project.js'; import { buildVrm, check } from '../src/vrm.js'; import { inspectPose, worldMatrices } from '../src/pose.js'; import * as M from '../src/math.js';

const ab = u => u.buffer.slice(u.byteOffset, u.byteOffset + u.length), near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-5, `${a} ≠ ${b}`));
// 0.x は -Z が正面で、モデルの左は -X
const NODES = [['Hips', null, [0, 1, 0]], ['Spine', 0, [0, .1, 0]], ['Head', 1, [0, .4, 0]], ['LA', 1, [-.15, .3, 0]], ['LF', 3, [-.25, 0, 0]], ['LH', 4, [-.25, 0, 0]], ['RA', 1, [.15, .3, 0]], ['RF', 6, [.25, 0, 0]], ['RH', 7, [.25, 0, 0]], ['LU', 0, [-.1, 0, 0]], ['LL', 9, [0, -.45, 0]], ['LT', 10, [0, -.45, 0]], ['RU', 0, [.1, 0, 0]], ['RL', 12, [0, -.45, 0]], ['RT', 13, [0, -.45, 0]], ['hair_a', 2, [0, .1, .1]], ['hair_b', 15, [0, -.1, .02]], ['hair_c', 15, [.05, -.1, 0]], ['LThumb1', 5, [-.02, 0, -.02]], ['LThumb2', 18, [-.02, 0, 0]], ['LThumb3', 19, [-.02, 0, 0]]];
const BONE = ['hips', 'spine', 'head', 'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand', 'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot'];
const v3 = (x, y, z) => ({ x, y, z });
function vrm0(edit = () => {}) {
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 21] }], nodes: NODES.map(([name, , translation]) => ({ name, translation })), extensionsUsed: ['VRM'] }, w = new BinWriter(json);
  NODES.forEach(([, p], i) => { if (p !== null) (json.nodes[p].children ??= []).push(i); }); json.nodes.push({ name: 'Body', mesh: 0, skin: 0 });
  json.images = ['a', 'b'].map(name => ({ name, mimeType: 'image/png', bufferView: w.view(new Uint8Array([0x89, 0x50, 0x4e, 0x47])) })); json.textures = [{ source: 1 }, { source: 0 }];
  json.materials = ['skin', 'glass', 'flat', 'metal', 'back'].map(name => ({ name, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1] } }));
  const world = worldMatrices(json), pos = w.accessor(new Float32Array(NODES.flatMap((_, i) => { const [x, y, z] = M.position(world[i]); return [x, y, z - .01]; })), 'VEC3', { minmax: true }), n = NODES.length, morph = [0, 1].map(k => ({ POSITION: w.sparseVec3(n, [2 + k], new Float32Array([.1, .2, .3])) }));
  const attributes = { POSITION: pos, NORMAL: w.accessor(new Float32Array(n * 3).map((_, i) => i % 3 === 2 ? -1 : 0), 'VEC3'), TANGENT: w.accessor(new Float32Array(n * 4).map((_, i) => [1, 0, 0, -1][i % 4]), 'VEC4'), JOINTS_0: w.accessor(new Uint16Array(n * 4).map((_, i) => i % 4 ? 0 : i / 4), 'VEC4'), WEIGHTS_0: w.accessor(new Float32Array(n * 4).map((_, i) => i % 4 ? 0 : 1), 'VEC4') };
  json.meshes = [{ primitives: [0, 1].map(material => ({ material, attributes: { ...attributes }, targets: morph, extras: { targetNames: ['m0', 'm1'] } })) }]; // 2つの primitive が同じ頂点を共有する（UniVRM の出力と同じ）
  json.skins = [{ joints: NODES.map((_, i) => i), inverseBindMatrices: w.accessor(new Float32Array(world.slice(0, n).flatMap(M.invert)), 'MAT4') }];
  json.extensions = { VRM: {
    meta: { title: '題名', version: '3', author: 'Foo, Inc.', contactInformation: 'c', reference: 'r', texture: 0, allowedUserName: 'Everyone', violentUssageName: 'Allow', sexualUssageName: 'Disallow', commercialUssageName: 'Allow', otherPermissionUrl: 'https://p.example', licenseName: 'CC_BY', otherLicenseUrl: 'https://l.example' },
    humanoid: { humanBones: [...BONE.map((bone, node) => ({ bone, node })), { bone: 'leftThumbProximal', node: 18 }, { bone: 'leftThumbIntermediate', node: 19 }, { bone: 'leftThumbDistal', node: 20 }, { bone: 'jaw', node: -1 }] },
    firstPerson: { firstPersonBone: 2, firstPersonBoneOffset: v3(.01, .06, .02), meshAnnotations: [{ mesh: 0, firstPersonFlag: 'ThirdPersonOnly' }], lookAtTypeName: 'Bone', lookAtHorizontalInner: { xRange: 30, yRange: 5 }, lookAtHorizontalOuter: { xRange: 40, yRange: 6 }, lookAtVerticalDown: { xRange: 50, yRange: 7 }, lookAtVerticalUp: { xRange: 60, yRange: 8 } },
    blendShapeMaster: { blendShapeGroups: [{ name: 'Joy', presetName: 'joy', binds: [{ mesh: 0, index: 1, weight: 70 }], materialValues: [{ materialName: 'skin', propertyName: '_Color', targetValue: [1, .5, 0, 1] }, { materialName: 'skin', propertyName: '_MainTex_ST', targetValue: [1, .5, .25, .1] }, { materialName: 'skin', propertyName: '_Cutoff', targetValue: [1] }] }, { name: 'A', presetName: 'unknown', isBinary: true, binds: [{ mesh: 0, index: 0, weight: 100 }] }, { name: 'ドヤ', presetName: 'unknown', binds: [{ mesh: 0, index: 0, weight: 50 }] }, { name: 'Blink_L', presetName: 'blink_l', binds: [{ mesh: 0, index: 0, weight: 100 }] }] },
    secondaryAnimation: { boneGroups: [{ comment: '', stiffiness: 1.5, gravityPower: .2, gravityDir: v3(1, 0, .5), dragForce: .3, center: -1, hitRadius: .02, bones: [15], colliderGroups: [0] }], colliderGroups: [{ node: 2, colliders: [{ offset: v3(.03, .1, .04), radius: .09 }] }] },
    materialProperties: [
      { name: 'skin', shader: 'VRM/MToon', renderQueue: 2450, floatProperties: { _BlendMode: 1, _Cutoff: .3, _ShadeShift: 0, _ShadeToony: .9, _IndirectLightIntensity: .1, _OutlineWidthMode: 1, _OutlineWidth: .5, _OutlineColorMode: 1, _OutlineLightingMix: .4, _CullMode: 0, _UvAnimScrollY: 2, _UvAnimRotation: .5 }, vectorProperties: { _Color: [.5, 1, 1, .5], _ShadeColor: [.5, .5, .5, 1], _MainTex: [.1, .2, .5, .25], _EmissionColor: [2, 1, 0, 1] }, textureProperties: { _MainTex: 0, _SphereAdd: 1 }, keywordMap: {} },
      ...[['glass', 3000, 2], ['back', 2990, 2]].map(([name, renderQueue, _BlendMode]) => ({ name, shader: 'VRM/MToon', renderQueue, floatProperties: { _BlendMode, _OutlineWidthMode: 0 }, vectorProperties: {}, textureProperties: {}, keywordMap: {} })), { name: 'flat', shader: 'VRM/UnlitCutout', renderQueue: 2450, floatProperties: { _Cutoff: .4 }, vectorProperties: {}, textureProperties: { _MainTex: 1 }, keywordMap: {} }, { name: 'metal', shader: 'VRM_USE_GLTFSHADER', renderQueue: 2000 }],
  } };
  edit(json); return ab(writeGlb(w.finish()));
}
const open = edit => openModel('old.vrm', vrm0(edit)), out = s => parseGlb(ab(buildVrm(s)));

test('VRM 0.x を開くと +Z 向きになり、そのまま 1.0 で書き出せる', async () => {
  const s = await open(); assert.deepEqual(check(s).errors, []); assert.equal(s.info.format, 'VRM 0.x'); const p = inspectPose(s.doc.json, s.map); assert.ok(!p.backward && Math.max(...Object.values(p.angles)) < .1);
  const doc = out(s), { json } = doc, w = worldMatrices(json), src = parseGlb(vrm0()), old = worldMatrices(src.json); assert.equal(json.extensions.VRM, undefined); assert.ok(!json.extensionsUsed.includes('VRM') && json.extensionsUsed.includes('VRMC_vrm')); assert.ok(json.nodes.every(n => !n.rotation));
  const turn = ([x, y, z]) => [-x, y, -z]; NODES.forEach((_, i) => near(M.position(w[i]), turn(M.position(old[i]))));
  const a = json.meshes[0].primitives[0], P = readAccessor(doc, a.attributes.POSITION), Q = readAccessor(src, src.json.meshes[0].primitives[0].attributes.POSITION); for (let i = 0; i < P.length; i += 3) near(P.slice(i, i + 3), turn(Q.slice(i, i + 3))); // 共有する頂点を二重に回さない
  near(readAccessor(doc, a.attributes.NORMAL).slice(0, 3), [0, 0, 1]); near(readAccessor(doc, a.attributes.TANGENT).slice(0, 4), [-1, 0, 0, -1]); near(readAccessor(doc, a.targets[1].POSITION).slice(9, 12), [-.1, .2, -.3]);
  const acc = json.accessors[a.attributes.POSITION], xs = [0, 1, 2].map(k => P.filter((_, i) => i % 3 === k)); near(acc.min, xs.map(x => Math.min(...x))); near(acc.max, xs.map(x => Math.max(...x)));
  const ibm = readAccessor(doc, json.skins[0].inverseBindMatrices); json.skins[0].joints.forEach((j, i) => near(M.mul(w[j], [...ibm.slice(i * 16, i * 16 + 16)]), M.ident()));
});
test('回転や行列の付いたノードも、同じ見た目のまま向きが変わる', async () => {
  const edit = j => { j.nodes[3].rotation = M.qnorm([.1, .2, .3, .9]); j.nodes[6].matrix = M.trs([.15, .3, 0], M.qnorm([.3, -.2, .1, .9])); delete j.nodes[6].translation; }, old = worldMatrices(parseGlb(vrm0(edit)).json), w = worldMatrices((await open(edit)).doc.json), R = M.qmat([0, 1, 0, 0]);
  for (const i of [3, 5, 6, 8]) near(w[i], M.mulAll(R, old[i], R));
});
test('ボーン、表情、視線、一人称を 1.0 の形にする', async () => {
  const v = out(await open()).json.extensions.VRMC_vrm, b = v.humanoid.humanBones; assert.equal(b.leftThumbMetacarpal.node, 18); assert.equal(b.leftThumbProximal.node, 19); assert.equal(b.leftThumbDistal.node, 20); assert.equal(b.leftUpperArm.node, 3); assert.equal(b.jaw, undefined);
  const e = v.expressions; assert.deepEqual(e.preset.happy.morphTargetBinds, [{ node: 21, index: 1, weight: .7 }]); assert.equal(e.preset.aa.isBinary, true); assert.ok(e.preset.blinkLeft); assert.deepEqual(Object.keys(e.custom), ['ドヤ']); assert.equal(e.custom['ドヤ'].morphTargetBinds[0].weight, .5);
  assert.deepEqual(e.preset.happy.materialColorBinds, [{ material: 0, type: 'color', targetValue: [1, .5, 0, 1] }]); near(e.preset.happy.textureTransformBinds[0].offset, [.25, .4]); assert.deepEqual(e.preset.happy.textureTransformBinds[0].scale, [1, .5]);
  assert.deepEqual(v.lookAt, { offsetFromHeadBone: [-.01, .06, .02], type: 'bone', rangeMapHorizontalInner: { inputMaxValue: 30, outputScale: 5 }, rangeMapHorizontalOuter: { inputMaxValue: 40, outputScale: 6 }, rangeMapVerticalDown: { inputMaxValue: 50, outputScale: 7 }, rangeMapVerticalUp: { inputMaxValue: 60, outputScale: 8 } }); assert.deepEqual(v.firstPerson.meshAnnotations, [{ node: 21, type: 'thirdPersonOnly' }]);
});
test('利用条件は、0.x にない項目を最も厳しくする', async () => {
  const s = await open(), m = out(s).json.extensions.VRMC_vrm.meta; assert.deepEqual([m.name, m.version, m.authors, m.references, m.thumbnailImage], ['題名', '3', ['Foo, Inc.'], ['r'], 1]); assert.deepEqual([m.avatarPermission, m.commercialUsage, m.modification, m.creditNotation, m.allowRedistribution, m.allowExcessivelyViolentUsage, m.allowExcessivelySexualUsage], ['everyone', 'personalProfit', 'prohibited', 'required', false, true, false]);
  assert.equal(m.otherLicenseUrl, 'https://l.example'); assert.match(m.thirdPartyLicenses, /p\.example.*CC_BY/); assert.ok(s.warnings.some(w => /CC_BY/.test(w))); assert.ok(!s.warnings.some(w => /禁止されています/.test(w)));
  const x = out(await open(j => { j.extensions.VRM.meta = { title: 'x', author: 'y', allowedUserName: '?', commercialUssageName: 3 }; })).json.extensions.VRMC_vrm.meta; assert.deepEqual([x.avatarPermission, x.commercialUsage, x.allowExcessivelyViolentUsage], ['onlyAuthor', 'personalNonProfit', false]);
});
test('揺れものを枝ごとの列にし、末端に 7cm の終点を足す', async () => {
  const { json } = out(await open()), sb = json.extensions.VRMC_springBone, w = worldMatrices(json); assert.deepEqual(sb.springs.map(s => s.joints.map(j => json.nodes[j.node].name)), [['hair_a', 'hair_b', 'hair_b_end'], ['hair_c', 'hair_c_end']]);
  const j = sb.springs[0].joints; assert.deepEqual(j[0], { node: 15, hitRadius: .02, stiffness: 1.5, gravityPower: .2, gravityDir: [-1, 0, .5], dragForce: .3 }); assert.ok(Math.abs(Math.hypot(...M.sub(M.position(w[j[2].node]), M.position(w[j[1].node]))) - .07) < 1e-6);
  assert.deepEqual(sb.colliders, [{ node: 2, shape: { sphere: { offset: [-.03, .1, .04], radius: .09 } } }]); assert.deepEqual(sb.springs[0].colliderGroups, [0]); assert.equal(sb.springs[0].center, undefined);
});
test('素材を MToon 1.0 と Unlit に換算する', async () => {
  const { json } = out(await open()), [skin, glass, flat, metal, back] = json.materials, mt = skin.extensions.VRMC_materials_mtoon, st = { offset: [.1, .55], scale: [.5, .25] };
  near(skin.pbrMetallicRoughness.baseColorFactor, [.214041, 1, 1, .5]); near(mt.shadeColorFactor, [.214041, .214041, .214041]); near([mt.shadingShiftFactor, mt.shadingToonyFactor, mt.giEqualizationFactor, mt.outlineWidthFactor, mt.outlineLightingMixFactor, mt.uvAnimationScrollYSpeedFactor, mt.uvAnimationRotationSpeedFactor], [-.05, .95, .9, .005, .4, -2, Math.PI]);
  assert.deepEqual([skin.alphaMode, skin.alphaCutoff, skin.doubleSided, mt.outlineWidthMode], ['MASK', .3, true, 'worldCoordinates']); for (const t of [skin.pbrMetallicRoughness.baseColorTexture, mt.shadeMultiplyTexture]) { assert.equal(t.index, 0); near(t.extensions.KHR_texture_transform.offset, st.offset); assert.deepEqual(t.extensions.KHR_texture_transform.scale, st.scale); } assert.deepEqual(mt.matcapTexture, { index: 1 });
  assert.deepEqual(skin.emissiveFactor, [1, .5, 0]); assert.equal(skin.extensions.KHR_materials_emissive_strength.emissiveStrength, 2); for (const e of ['KHR_texture_transform', 'KHR_materials_emissive_strength', 'VRMC_materials_mtoon', 'KHR_materials_unlit']) assert.ok(json.extensionsUsed.includes(e), e);
  assert.deepEqual([glass, back].map(m => [m.alphaMode, m.extensions.VRMC_materials_mtoon.renderQueueOffsetNumber]), [['BLEND', 0], ['BLEND', -1]]); // 並び順が違っても名前で対応づける
  assert.equal(flat.alphaCutoff, .4); assert.ok(flat.extensions.KHR_materials_unlit && !flat.extensions.VRMC_materials_mtoon); assert.equal(metal.extensions, undefined);
});
test('書き出した 1.0 を開き直しても変わらず、設定が欠けた 0.x も開ける', async () => {
  const a = out(await open()), b = out(await openModel('n.vrm', ab(writeGlb(a)))); assert.deepEqual(b.json, a.json);
  const s = await open(j => { j.extensions.VRM = { meta: null }; }); assert.equal(s.map.hips, 0); assert.ok(s.springs.every(g => !g.on)); assert.ok(check(s).errors.some(e => /作者名/.test(e)));
});
