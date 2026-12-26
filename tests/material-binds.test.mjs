import test from 'node:test'; import assert from 'node:assert/strict';
import { BinWriter, writeGlb } from '../src/glb.js'; import { openModel } from '../src/project.js'; import { check, compose } from '../src/vrm.js'; import { applySettings, saveSettings } from '../src/settings.js'; import { missingWinks } from '../src/split.js';
import { applyEffects, colorOf, hasTexture, materialEffects, transformOf, usableTypes } from '../src/material-binds.js'; import { newExpression } from '../src/expressions.js';

const ab = u => u.buffer.slice(u.byteOffset, u.byteOffset + u.length), near = (a, b) => { assert.equal(a.length, b.length); a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-9, `${a} / ${b}`)); };
const toon = (x = {}) => ({ pbrMetallicRoughness: { baseColorFactor: [.5, .5, .5, 1], baseColorTexture: { index: 0 } }, extensions: { VRMC_materials_mtoon: { specVersion: '1.0', shadeColorFactor: [.2, .2, .2], shadeMultiplyTexture: { index: 0 }, ...x } } });
async function open(names, expressions) {
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Body', mesh: 0 }], materials: names.map(name => ({ name })) }, w = new BinWriter(json);
  json.meshes = [{ primitives: names.map((_, material) => ({ material, attributes: { POSITION: w.accessor(new Float32Array(9), 'VEC3', { minmax: true }) } })) }]; if (expressions) { json.extensionsUsed = ['VRMC_vrm']; json.extensions = { VRMC_vrm: { specVersion: '1.0', meta: { modification: 'allowModification' }, humanoid: { humanBones: {} }, expressions } }; }
  return openModel(expressions ? 'a.vrm' : 'a.glb', ab(writeGlb(w.finish())));
}
const fx = (colorBinds, uvBinds, weight = 1) => ({ colorBinds, uvBinds, weight });

test('色は、元の値との差を強さに応じて足し合わせ、元の素材を変えない', () => {
  const src = [toon(), toon()], copy = structuredClone(src), red = { material: 0, type: 'color', targetValue: [1, 0, 0, 0] }, out = applyEffects(src, [fx([red], [], .5), fx([{ material: 0, type: 'shadeColor', targetValue: [1, .2, .2, 1] }, { ...red, targetValue: [.5, 1, .5, 1] }], [], .5)]);
  near(colorOf(out[0], 'color'), [.75, .5, .25, .5]); near(colorOf(out[0], 'shadeColor'), [.6, .2, .2, 1]); assert.equal(out[1], src[1]); assert.deepEqual(src, copy);
  near(colorOf(applyEffects(src, [fx([red], []), fx([red], [])])[0], 'color'), [1, 0, 0, 0]); // 重ねても 0〜1 に収める
});
test('テクスチャの位置は、既存の変形を基に、MatCap 以外のすべての画像に効く', () => {
  const m = toon({ matcapTexture: { index: 0 }, rimMultiplyTexture: { index: 0 } }); m.pbrMetallicRoughness.baseColorTexture.extensions = { KHR_texture_transform: { offset: [.5, 0], scale: [.5, 1], texCoord: 0 } }; assert.deepEqual(transformOf(m), { scale: [.5, 1], offset: [.5, 0] });
  const [o] = applyEffects([m], [fx([], [{ material: 0, scale: [1, 1], offset: [0, 1] }], .5)]), mt = o.extensions.VRMC_materials_mtoon, T = t => t.extensions?.KHR_texture_transform;
  assert.deepEqual(T(o.pbrMetallicRoughness.baseColorTexture), { offset: [.25, .5], scale: [.75, 1], texCoord: 0 }); assert.deepEqual(T(mt.shadeMultiplyTexture), { scale: [1, 1], offset: [0, .5] }); assert.ok(T(mt.rimMultiplyTexture)); assert.equal(T(mt.matcapTexture), undefined); assert.equal(hasTexture({}), false);
});
test('素材の見た目で使えない色は変えない', () => {
  const unlit = { extensions: { KHR_materials_unlit: {} } }; assert.deepEqual(usableTypes(unlit), ['color']); assert.deepEqual(usableTypes({}), ['color', 'emissionColor']); assert.ok(!usableTypes(toon()).includes('matcapColor')); assert.ok(usableTypes(toon({ matcapTexture: { index: 0 } })).includes('matcapColor'));
  assert.deepEqual(applyEffects([unlit], [fx([{ material: 0, type: 'rimColor', targetValue: [1, 1, 1, 1] }, { material: 7, type: 'color', targetValue: [1, 1, 1, 1] }], [{ material: 7, scale: [1, 1], offset: [0, 0] }])]), [unlit]);
});
test('視線など途中の強さでも効き、オンかオフの表情は半分を境に切り替わる', () => {
  const e = { lookUp: { ...newExpression(), uvBinds: [{}] }, blink: { ...newExpression(), colorBinds: [{}], isBinary: true }, aa: newExpression() };
  assert.deepEqual(materialEffects(e, { lookUp: .3, blink: .6, aa: 1 }).map(x => x.weight), [.3, 1]); assert.deepEqual(materialEffects(e, { blink: .5, none: 1 }), []);
});
test('素材だけの表情を書き出し、差分ファイルでは素材の名前で戻す', async () => {
  const s = await open(['skin', 'eye']), e = s.expressions; assert.ok(check(s).warnings.some(w => /表情が1つも/.test(w))); const C = { material: 0, type: 'color', targetValue: [1, .5, .5, 1] }, U = { material: 1, scale: [1, 1], offset: [.5, 0] };
  e.happy.colorBinds.push(C); e.blinkLeft.uvBinds.push(U); assert.ok(!check(s).warnings.some(w => /表情が1つも/.test(w))); const { preset } = compose(s).json.extensions.VRMC_vrm.expressions; assert.deepEqual(Object.keys(preset), ['happy', 'blinkLeft']); assert.deepEqual(preset.happy.materialColorBinds, [C]); assert.deepEqual(preset.blinkLeft.textureTransformBinds, [U]); assert.equal(preset.happy.morphTargetBinds, undefined);
  const saved = JSON.parse(JSON.stringify(saveSettings(s))), b = await open(['new', 'eye', 'skin']); applySettings(b, saved); assert.deepEqual(b.warnings, s.warnings); assert.deepEqual(b.expressions.happy.colorBinds, [{ ...C, material: 2 }]); assert.deepEqual(b.expressions.blinkLeft.uvBinds, [U]);
  saved.expressions.happy.materialColors.push({ material: 'x', type: 'color', value: [1, 1, 1, 1] }, { material: 'skin', type: 'constructor', value: [1, 1, 1, 1] }, { material: 'skin', type: 'color', value: [2, 1, 1, 1] }, null); saved.expressions.blinkLeft.textureTransforms = [{ material: 'eye', scale: [1], offset: [0, 0] }];
  const c = await open(['skin', 'eye']); applySettings(c, saved); assert.equal(c.expressions.happy.colorBinds.length, 1); assert.equal(c.expressions.blinkLeft.uvBinds.length, 0); assert.ok(c.warnings.some(w => /素材「x」/.test(w))); assert.ok(c.warnings.some(w => /happy.materialColors/.test(w) && /blinkLeft.textureTransforms/.test(w)));
  e.blink.binds = [{ node: 0, index: 0, weight: 1 }]; assert.deepEqual(missingWinks(s), ['blinkRight']); // 素材を割り当てた片目は、モーフで上書きしない
});
test('VRM の素材の変化を引き継ぎ、壊れた指定は除いて知らせる', async () => {
  const good = { material: 0, type: 'rimColor', targetValue: [3, 0, 0, 1], extras: { a: 1 } }, s = await open(['a'], { preset: { happy: { materialColorBinds: [good, { material: 5, type: 'color', targetValue: [1, 1, 1, 1] }, { material: 0, type: '?', targetValue: [1, 1, 1, 1] }, { material: 0, type: 'color', targetValue: [1] }], textureTransformBinds: [{ material: 0, offset: [.5, 0] }, { material: 0, scale: 2 }] } } });
  assert.ok(s.warnings.some(w => /素材の指定が正しくない 4 件/.test(w))); const { happy } = compose(s).json.extensions.VRMC_vrm.expressions.preset; assert.deepEqual(happy.materialColorBinds, [good]); assert.deepEqual(happy.textureTransformBinds, [{ material: 0, scale: [1, 1], offset: [.5, 0] }]);
});
