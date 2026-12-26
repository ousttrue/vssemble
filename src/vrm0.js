// VRM 0.x → VRM 1.0 の移行。glTF を 1.0 の形に書き換え、あとは vrm-import.js の引き継ぎに任せる
// 換算の規則は UniVRM（MIT）の Migration に合わせる
import { msg, part } from './i18n.js';
import { worldMatrices } from './pose.js';
import * as M from './math.js';
const NONE = part('（なし）');

export const isVrm0 = json => !!json.extensions?.VRM && !/^1\.0/.test(json.extensions.VRMC_vrm?.specVersion ?? '');
const list = v => Array.isArray(v) ? v : [], num = (v, d) => Number.isFinite(v) ? v : d, str = v => typeof v === 'string' ? v : '', neg = v => v ? -v : 0;
// 0.x の設定は Unity の左手系のまま入っている。正面を +Z にした右手系では x が反転する
const unity = v => [neg(num(v?.x, 0)), num(v?.y, 0), num(v?.z, 0)];
const linear = v => v <= 0.04045 ? Math.max(0, v) / 12.92 : ((v + 0.055) / 1.055) ** 2.4;

// 0.x は -Z が正面。頂点、ノード、inverseBindMatrix をすべて Y 軸で 180° 回す。ノードの回転を増やさないため、根元だけを回す方法は使わない
const MATRIX = [1, 3, 4, 6, 9, 11, 12, 14]; // 180° 回転で挟んだときに符号が変わる要素
export function turnModel({ json, bin }) {
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength), done = new Uint8Array((bin.length >> 2) + 1); // 複数の accessor が共有する値を二重に反転しない
  const flip = (view, offset, count, width, at) => {
    const v = json.bufferViews[view], base = (v?.byteOffset ?? 0) + (offset ?? 0), stride = v?.byteStride || width * 4;
    if (!v || base % 4 || stride % 4 || base + (count ? stride * (count - 1) + width * 4 : 0) > bin.length) throw new Error(msg('VRMのデータ範囲が不正です'));
    for (let i = 0; i < count; i++) for (const k of at) { const p = base + i * stride + k * 4; if (done[p >> 2]) continue; done[p >> 2] = 1; dv.setFloat32(p, neg(dv.getFloat32(p, true)), true); }
  };
  const seen = new Set(), turn = (id, width, at) => {
    const a = json.accessors[id]; if (!a || seen.has(id)) return; seen.add(id); if (a.componentType !== 5126) throw new Error(msg('頂点の形式に対応していないVRMです'));
    if (a.bufferView !== undefined) flip(a.bufferView, a.byteOffset, a.count, width, at); if (a.sparse?.count) flip(a.sparse.values.bufferView, a.sparse.values.byteOffset, a.sparse.count, width, at);
    if (a.min && a.max) for (const k of at) [a.min[k], a.max[k]] = [neg(a.max[k]), neg(a.min[k])];
  };
  for (const m of json.meshes) for (const p of m.primitives) { for (const x of [p.attributes, ...p.targets ?? []]) { turn(x.POSITION, 3, [0, 2]); turn(x.NORMAL, 3, [0, 2]); } turn(p.attributes.TANGENT, 4, [0, 2]); for (const t of p.targets ?? []) turn(t.TANGENT, 3, [0, 2]); }
  for (const s of json.skins ?? []) turn(s.inverseBindMatrices, 16, MATRIX);
  for (const n of json.nodes) { if (n.matrix) for (const k of MATRIX) n.matrix[k] = neg(n.matrix[k]); for (const v of [n.translation, n.rotation]) if (v) { v[0] = neg(v[0]); v[2] = neg(v[2]); } }
}

const ALLOW = { OnlyAuthor: 'onlyAuthor', ExplicitlyLicensedPerson: 'onlySeparatelyLicensedPerson', Everyone: 'everyone' };
function migrateMeta(json, src) {
  const license = str(src.otherLicenseUrl), permission = str(src.otherPermissionUrl), name = str(src.licenseName), notes = [];
  if (license && permission && license !== permission) notes.push(`VRM 0.x の otherPermissionUrl: ${permission}`); if (name && !['Other', 'Redistribution_Prohibited'].includes(name)) notes.push(`VRM 0.x の licenseName: ${name}`);
  const image = json.textures?.[src.texture]?.source;
  return { name: str(src.title), version: str(src.version), authors: str(src.author) ? [src.author] : [], contactInformation: str(src.contactInformation), references: str(src.reference) ? [src.reference] : [], ...(notes.length && { thirdPartyLicenses: notes.join(' / ') }), otherLicenseUrl: license || permission, ...(image !== undefined && { thumbnailImage: image }),
    avatarPermission: ALLOW[src.allowedUserName] ?? 'onlyAuthor', commercialUsage: src.commercialUssageName === 'Allow' ? 'personalProfit' : 'personalNonProfit', allowExcessivelyViolentUsage: src.violentUssageName === 'Allow', allowExcessivelySexualUsage: src.sexualUssageName === 'Allow' }; // Ussage は 0.x の仕様どおりの綴り
}

const THUMB = { ThumbProximal: 'ThumbMetacarpal', ThumbIntermediate: 'ThumbProximal' };
const migrateBones = src => Object.fromEntries(list(src?.humanBones).filter(b => typeof b?.bone === 'string' && b.node >= 0).map(b => [b.bone.replace(/Thumb(Proximal|Intermediate)$/, k => THUMB[k]), { node: b.node }]));

const PRESET = { neutral: 'neutral', a: 'aa', i: 'ih', u: 'ou', e: 'ee', o: 'oh', blink: 'blink', blink_l: 'blinkLeft', blink_r: 'blinkRight', joy: 'happy', angry: 'angry', sorrow: 'sad', fun: 'relaxed', surprised: 'surprised', lookup: 'lookUp', lookdown: 'lookDown', lookleft: 'lookLeft', lookright: 'lookRight' };
const COLOR = { _Color: 'color', _EmissionColor: 'emissionColor', _ShadeColor: 'shadeColor', _RimColor: 'rimColor', _OutlineColor: 'outlineColor' };
function migrateExpressions(json, src, nodesOf, warnings) {
  const preset = new Map(), custom = new Map(); let lost = 0;
  for (const g of list(src?.blendShapeGroups)) {
    const name = str(g.name), id = str(g.presetName).toLowerCase(), key = PRESET[!id || id === 'unknown' ? name.toLowerCase() : id], e = { isBinary: g.isBinary === true, morphTargetBinds: [], materialColorBinds: [], textureTransformBinds: [] }; // 種類が unknown でも、名前が Joy などなら標準の表情として扱う
    for (const b of list(g.binds)) for (const node of nodesOf(b.mesh)) e.morphTargetBinds.push({ node, index: b.index, weight: Math.max(0, Math.min(1, num(b.weight, 100) / 100)) });
    for (const v of list(g.materialValues)) {
      const material = list(json.materials).findIndex(m => m.name === v.materialName), t = list(v.targetValue).map(x => num(x, 0)), p = v.propertyName; if (material < 0) { lost++; continue; }
      if (COLOR[p] && t.length >= 3) e.materialColorBinds.push({ material, type: COLOR[p], targetValue: [...t.slice(0, 3), t[3] ?? 1] }); // 色空間は仕様に定めがない。UniVRM と同じく、換算せずに渡す
      else if (/^_MainTex_ST(_[ST])?$/.test(p) && t.length === 4) { // 1.0 は左上が原点なので、縦の位置を反転する
        let b = e.textureTransformBinds.find(x => x.material === material); if (!b) e.textureTransformBinds.push(b = { material, scale: [1, 1], offset: [0, 0] });
        if (!p.endsWith('_T')) { b.scale[0] = t[0]; b.offset[0] = t[2]; } if (!p.endsWith('_S')) { b.scale[1] = t[1]; b.offset[1] = 1 - t[3] - t[1]; }
      } else lost++;
    }
    const to = key ? preset : custom, k = key ?? (name || `表情${custom.size + 1}`); if (!to.has(k)) to.set(k, e);
  }
  if (lost) warnings.push(msg`表情の素材の変化のうち、VRM 1.0 にない ${lost} 件を除きました`);
  return { preset: Object.fromEntries(preset), custom: Object.fromEntries(custom) };
}

const FLAG = { auto: 'auto', both: 'both', thirdpersononly: 'thirdPersonOnly', firstpersononly: 'firstPersonOnly' };
function migrateLookAt(src) {
  const type = str(src.lookAtTypeName).toLowerCase() === 'blendshape' ? 'expression' : 'bone', range = k => ({ inputMaxValue: num(src[k]?.xRange, 90), outputScale: num(src[k]?.yRange, type === 'bone' ? 10 : 1) });
  return { type, ...(src.firstPersonBoneOffset && { offsetFromHeadBone: unity(src.firstPersonBoneOffset) }), rangeMapHorizontalInner: range('lookAtHorizontalInner'), rangeMapHorizontalOuter: range('lookAtHorizontalOuter'), rangeMapVerticalDown: range('lookAtVerticalDown'), rangeMapVerticalUp: range('lookAtVerticalUp') };
}

// 0.x は根元のノードから下をすべて揺らす。1.0 は枝分かれのない列なので、枝ごとに分ける
function migrateSprings(json, src) {
  const colliders = [], ok = i => Number.isInteger(i) && json.nodes[i] !== undefined;
  const colliderGroups = list(src.colliderGroups).map(g => ({ name: json.nodes[g.node]?.name, colliders: !ok(g.node) ? [] : list(g.colliders).map(c => colliders.push({ node: g.node, shape: { sphere: { offset: unity(c.offset), radius: num(c.radius, 0) } } }) - 1) }));
  const world = worldMatrices(json), parent = new Map(json.nodes.flatMap((n, i) => (n.children ?? []).map(c => [c, i]))), used = new Set(), springs = [];
  for (const g of list(src.boneGroups)) {
    const joint = { hitRadius: num(g.hitRadius, 0), stiffness: num(g.stiffiness, 1), gravityPower: num(g.gravityPower, 0), gravityDir: g.gravityDir ? unity(g.gravityDir) : [0, -1, 0], dragForce: num(g.dragForce, 0.5) }; // stiffiness は 0.x の仕様どおりの綴り
    const start = i => {
      const joints = [], later = [];
      for (let n = i; ok(n) && world[n] && !used.has(n); n = json.nodes[n].children?.[0]) { used.add(n); joints.push({ node: n, ...joint }); later.push(...(json.nodes[n].children ?? []).slice(1)); }
      if (joints.length) {
        const last = joints.at(-1).node;
        if (!json.nodes[last].children?.length) { // 0.x は末端の 7cm 先を終点とみなす
          const d = M.sub(M.position(world[last]), M.position(world[parent.get(last)] ?? world[last])), v = Math.hypot(...d) > 1e-6 ? M.norm(d) : [0, -1, 0];
          const end = json.nodes.push({ name: `${json.nodes[last].name ?? 'node'}_end`, translation: M.dir(M.invert(world[last]), v.map(x => x * 0.07)) }) - 1; json.nodes[last].children = [end]; used.add(end); joints.push({ node: end });
        }
        if (joints.length > 1) springs.push({ name: str(g.comment) || json.nodes[i].name, joints, colliderGroups: list(g.colliderGroups).filter(k => colliderGroups[k]), ...(ok(g.center) && { center: g.center }) });
      }
      later.forEach(start);
    };
    list(g.bones).forEach(start);
  }
  return { specVersion: '1.0', colliders, colliderGroups, springs };
}

function migrateMaterials(json, props, use, warnings) {
  const found = list(json.materials).map((m, i) => props[i]?.name === m.name ? props[i] : props.find(p => p?.name === m.name) ?? props[i]), unknown = new Set();
  const kind = p => { if (p?.shader === 'VRM/UnlitTransparentZWrite') return 3; if (p?.shader !== 'VRM/MToon') return 0; const b = p.floatProperties?._BlendMode, k = p.keywordMap ?? {}; return [0, 1, 2, 3].includes(b) ? b : k._ALPHABLEND_ON ? p.floatProperties?._ZWrite === 1 ? 3 : 2 : k._ALPHATEST_ON ? 1 : 0; }; // 0 不透明 / 1 切り抜き / 2 半透明 / 3 半透明 + ZWrite
  const queue = p => p.renderQueue > 0 ? p.renderQueue : kind(p) === 3 ? 2501 : 3000, queues = k => [...new Set(found.filter(p => kind(p) === k).map(queue))].sort((a, b) => a - b), order = { 2: queues(2), 3: queues(3) };
  const offset = p => { const k = kind(p), o = order[k], i = o?.indexOf(queue(p)); return k === 2 ? Math.max(-9, i - o.length + 1) : k === 3 ? Math.min(9, i) : 0; }; // 描画順は、使われている番号を詰めて -9〜0 / 0〜9 に収める
  found.forEach((p, i) => {
    const old = json.materials[i], shader = str(p?.shader); if (!p || shader === 'VRM_USE_GLTFSHADER') return;
    const unlit = /^VRM\/Unlit(Texture|Transparent|Cutout)$/.test(shader), mtoon = shader === 'VRM/MToon' || shader === 'VRM/UnlitTransparentZWrite'; if (!unlit && !mtoon) { unknown.add(shader || NONE); return; }
    const f = p.floatProperties ?? {}, c = p.vectorProperties ?? {}, float = (k, d) => num(f[k], d), color = (k, d) => (Array.isArray(c[k]) && c[k].length >= 3 ? c[k] : d).map(v => num(v, 0));
    const st = c._MainTex, moved = Array.isArray(st) && st.length === 4 && st.every(Number.isFinite) && st.some((v, k) => v !== [0, 0, 1, 1][k]); // [位置x, 位置y, 倍率x, 倍率y]
    const tex = (k, plain) => { const index = p.textureProperties?.[k]; if (!json.textures?.[index]) return; if (!moved || plain) return { index }; use('KHR_texture_transform'); return { index, extensions: { KHR_texture_transform: { offset: [st[0], 1 - st[1] - st[3]], scale: [st[2], st[3]] } } }; };
    const put = (k, v) => v && { [k]: v }, base = color('_Color', [1, 1, 1, 1]), rgb = base.slice(0, 3).map(linear), main = tex('_MainTex'), blend = kind(p);
    const m = json.materials[i] = { name: old.name, pbrMetallicRoughness: { baseColorFactor: [...rgb, base[3] ?? 1], ...put('baseColorTexture', main), metallicFactor: 0, roughnessFactor: 0.9 }, extensions: { KHR_materials_unlit: {} }, ...(old.extras && { extras: old.extras }) }; use('KHR_materials_unlit');
    const mode = unlit ? { Transparent: 'BLEND', Cutout: 'MASK' }[shader.slice(9)] : ['', 'MASK', 'BLEND', 'BLEND'][blend]; if (mode) m.alphaMode = mode; if (mode === 'MASK') m.alphaCutoff = float('_Cutoff', 0.5);
    if (unlit) return; use('VRMC_materials_mtoon');
    const common = { specVersion: '1.0', transparentWithZWrite: blend === 3, renderQueueOffsetNumber: offset(p) };
    if (shader !== 'VRM/MToon') { m.extensions.VRMC_materials_mtoon = { ...common, shadeColorFactor: rgb, ...put('shadeMultiplyTexture', main), shadingShiftFactor: 0, shadingToonyFactor: 0.9, giEqualizationFactor: 0.9, outlineWidthMode: 'none' }; return; } // 影の色を基本色と同じにして、陰影をなくす
    m.doubleSided = float('_CullMode', 2) !== 2; const normal = tex('_BumpMap'); if (normal) m.normalTexture = { ...normal, scale: float('_BumpScale', 1) };
    const glow = color('_EmissionColor', [0, 0, 0]).slice(0, 3).map(v => Math.max(0, v)), strength = Math.max(1, ...glow); m.emissiveFactor = glow.map(v => v / strength); Object.assign(m, put('emissiveTexture', tex('_EmissionMap'))); if (strength > 1) { m.extensions.KHR_materials_emissive_strength = { emissiveStrength: strength }; use('KHR_materials_emissive_strength'); }
    const shift = float('_ShadeShift', 0), lit = 1 + (shift - 1) * float('_ShadeToony', 0.9), clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v)), matcap = tex('_SphereAdd', true), outline = ['none', 'worldCoordinates', 'screenCoordinates'][float('_OutlineWidthMode', 0)] ?? 'none', lin = (k, d) => color(k, d).slice(0, 3).map(linear);
    m.extensions.VRMC_materials_mtoon = { ...common, shadeColorFactor: lin('_ShadeColor', [0.97, 0.81, 0.86]), ...put('shadeMultiplyTexture', tex('_ShadeTexture') ?? tex('_MainTex')), shadingShiftFactor: clamp(-(lit + shift) / 2, -1, 1), shadingToonyFactor: clamp((2 - (lit - shift)) / 2, 0, 1), giEqualizationFactor: clamp(1 - float('_IndirectLightIntensity', 0.1), 0, 1),
      ...(matcap ? { matcapTexture: matcap, matcapFactor: [1, 1, 1] } : { matcapFactor: [0, 0, 0] }), parametricRimColorFactor: lin('_RimColor', [0, 0, 0]), parametricRimFresnelPowerFactor: float('_RimFresnelPower', 1), parametricRimLiftFactor: float('_RimLift', 0), ...put('rimMultiplyTexture', tex('_RimTexture')), rimLightingMixFactor: 1,
      outlineWidthMode: outline, ...(outline !== 'none' && { outlineWidthFactor: float('_OutlineWidth', 0) * (outline === 'screenCoordinates' ? 0.005 : 0.01) }), ...put('outlineWidthMultiplyTexture', tex('_OutlineWidthTexture')), outlineColorFactor: lin('_OutlineColor', [0, 0, 0]), outlineLightingMixFactor: float('_OutlineColorMode', 0) === 1 ? float('_OutlineLightingMix', 1) : 0,
      ...put('uvAnimationMaskTexture', tex('_UvAnimMaskTexture')), uvAnimationScrollXSpeedFactor: float('_UvAnimScrollX', 0), uvAnimationScrollYSpeedFactor: neg(float('_UvAnimScrollY', 0)), uvAnimationRotationSpeedFactor: float('_UvAnimRotation', 0) * 2 * Math.PI };
  });
  if (unknown.size) warnings.push(msg`対応していないシェーダーの素材は、見た目が変わることがあります（${[...unknown]}）`);
}

// doc（parseGlb の結果）を直接書き換える
export function migrateVrm0(doc, warnings) {
  const { json } = doc, src = json.extensions.VRM, used = new Set(json.extensionsUsed ?? []), nodesOf = mesh => json.nodes.flatMap((n, i) => Number.isInteger(mesh) && n.mesh === mesh ? [i] : []);
  turnModel(doc); used.delete('VRM'); used.add('VRMC_vrm'); if (json.extensionsRequired) json.extensionsRequired = json.extensionsRequired.filter(e => e !== 'VRM');
  migrateMaterials(json, list(src.materialProperties), e => used.add(e), warnings);
  const first = src.firstPerson, vrm = { specVersion: '1.0', meta: migrateMeta(json, src.meta ?? {}), humanoid: { humanBones: migrateBones(src.humanoid) }, expressions: migrateExpressions(json, src.blendShapeMaster, nodesOf, warnings), ...(first && { lookAt: migrateLookAt(first) }),
    firstPerson: { meshAnnotations: list(first?.meshAnnotations).flatMap(a => nodesOf(a.mesh).map(node => ({ node, type: FLAG[str(a.firstPersonFlag).toLowerCase()] ?? 'auto' }))) } };
  const springs = src.secondaryAnimation && migrateSprings(json, src.secondaryAnimation); delete json.extensions.VRM; json.extensions = { ...json.extensions, VRMC_vrm: vrm, ...(springs && { VRMC_springBone: springs }) }; if (springs) used.add('VRMC_springBone'); json.extensionsUsed = [...used];
  const name = str(src.meta?.licenseName); warnings.push(msg`VRM 0.x にない利用条件（改変、再配布、クレジット表記など）は、最も厳しい設定にしました${name && name !== 'Other' ? part`。元のライセンスは ${name} です` : ''}。元の規約を確認し、「情報」タブで直してください`);
}
