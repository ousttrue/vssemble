// glTF ドキュメント + 編集内容 → VRM 1.0 (.vrm)
import { BinWriter, writeGlb } from './glb.js';
import { checkHumanoid } from './humanoid.js';
import { inspectPose, worldMatrices } from './pose.js';
import { buildSprings, checkSprings } from './springs.js';
import { readLook, slots, writeLook } from './mtoon.js';
import * as M from './math.js';

export const LICENSE_URL = 'https://vrm.dev/licenses/1.0/';
export const defaultMeta = () => ({ name: '', version: '1.0', authors: '', copyrightInformation: '', contactInformation: '', references: '', thirdPartyLicenses: '', otherLicenseUrl: '',
  avatarPermission: 'onlyAuthor', commercialUsage: 'personalNonProfit', creditNotation: 'required', modification: 'prohibited', allowRedistribution: false,
  allowExcessivelyViolentUsage: false, allowExcessivelySexualUsage: false, allowPoliticalOrReligiousUsage: false, allowAntisocialOrHateUsage: false });
export const defaultLookAt = map => ({ type: map.leftEye !== undefined && map.rightEye !== undefined ? 'bone' : 'expression', horizontal: 10, vertical: 10 });
const EXTENDED = 'VRMC_springBone_extended_collider';
const lines = s => String(s ?? '').split(/[\n,、]/).map(v => v.trim()).filter(Boolean);
export const imageMime = b => b?.[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? 'image/png' : b?.[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : null;

// state: { doc, map, expressions, springs, colliders, meta, lookAt, materials: [{ shading, alphaMode, doubleSided, shade, bytes }], needsTexture }
export function check(state) {
  const { doc, map, meta } = state, errors = [...checkHumanoid(doc.json, map), ...checkSprings(doc.json, map, state.springs)], warnings = [];
  if (!meta.name.trim()) errors.push('アバター名を入力してください');
  if (!lines(meta.authors).length) errors.push('作者名を1人以上入力してください');
  if (meta.otherLicenseUrl && !/^https?:\/\//.test(meta.otherLicenseUrl)) errors.push('その他ライセンスURLは http(s):// で始めてください');
  if (!doc.json.skins?.length) errors.push('スキン（ボーンに追従するメッシュ）がありません');
  const p = inspectPose(doc.json, map);
  if (p.backward) errors.push('モデルが後ろ（-Z）を向いています。「姿勢を補正」を押してください');
  if (p.sideways) errors.push('モデルが横を向いているか、左右のボーンが正しくありません');
  const bad = Object.values(p.angles).filter(a => a > 15); if (bad.length) warnings.push(`腕や脚がTポーズから最大 ${Math.round(Math.max(...bad))}° ずれています。「姿勢を補正」で直せます`);
  if (p.headY !== null && p.footY !== null) { const h = p.headY - p.footY; if (h < 0.2 || h > 4) warnings.push(`足から頭までが ${h.toFixed(2)} m です。単位が正しいか確認してください`); }
  state.materials.forEach((mat, i) => { for (const m of mat.shading === 'unlit' ? [mat] : slots(mat)) if (m.file && !m.bytes) warnings.push(`テクスチャ「${m.file}」が未読み込みです（${doc.json.materials[i].name}）`); });
  if (state.thumbnail?.file && !state.thumbnail.bytes) warnings.push(`サムネイル「${state.thumbnail.file}」が未読み込みです`);
  if (doc.json.nodes.some(n => n.scale?.some(v => Math.abs(v - 1) > 1e-3))) warnings.push('スケールの付いたノードがあります。アプリによって揺れや視線がずれることがあります');
  if (!Object.values(state.expressions).some(e => e.binds.length || e.extra)) warnings.push('表情が1つも割り当てられていません');
  return { errors, warnings, pose: p };
}

export function buildVrm(state) {
  const { errors } = check(state); if (errors.length) throw new Error(errors[0]);
  return writeGlb(compose(state));
}
// プレビューと書き出しの両方がこの結果を使う
export function compose({ doc, map, expressions, springs, colliders, meta, lookAt, materials, firstPerson, thumbnail }) {
  const json = structuredClone(doc.json), w = new BinWriter(json, doc.bin);
  delete json.animations; json.asset.generator = 'vssemble';
  const ext = new Set(json.extensionsUsed ?? []); for (const e of ['VRM', 'VRMC_vrm', 'VRMC_springBone', 'VRMC_materials_mtoon', EXTENDED]) { ext.delete(e); delete json.extensions?.[e]; } // ノードの VRMC_node_constraint などは、そのまま残す
  // テクスチャとマテリアル
  const seen = new Map(), embed = ({ bytes, file }, i) => { // 同じ画像は 1 つだけ入れる
    if (!seen.has(bytes)) {
      const mimeType = imageMime(bytes); if (!mimeType) throw new Error(`${file || 'テクスチャ'}: PNGかJPEGを指定してください`);
      json.images ??= []; json.samplers ??= []; json.textures ??= [];
      const source = json.images.push({ name: (file || `texture_${i}`).replace(/\.[^.]+$/, ''), mimeType, bufferView: w.view(bytes) }) - 1;
      const sampler = json.samplers.push({ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }) - 1;
      seen.set(bytes, json.textures.push({ source, sampler }) - 1);
    }
    return seen.get(bytes);
  };
  json.materials?.forEach((m, i) => {
    const s = materials[i]; if (!s) return; m.pbrMetallicRoughness ??= {}; const oldTex = m.pbrMetallicRoughness.baseColorTexture?.index, cutoff = m.alphaMode === 'MASK' ? m.alphaCutoff ?? 0.5 : 0.5;
    if (s.bytes) m.pbrMetallicRoughness.baseColorTexture = { ...m.pbrMetallicRoughness.baseColorTexture, index: embed(s, i) };
    m.doubleSided = s.doubleSided; delete m.alphaMode; delete m.alphaCutoff;
    if (s.alphaMode !== 'OPAQUE') m.alphaMode = s.alphaMode; if (s.alphaMode === 'MASK') m.alphaCutoff = cutoff;
    m.extensions ??= {}; delete m.extensions.VRMC_materials_mtoon; delete m.extensions.KHR_materials_unlit;
    if (s.shading !== 'pbr') { m.extensions.KHR_materials_unlit = {}; ext.add('KHR_materials_unlit'); }
    if (s.shading === 'mtoon' && s.raw) { // 読み込んだ VRM の値を基に、変えた所だけ上書きする
      const mt = m.extensions.VRMC_materials_mtoon = structuredClone(s.raw.mtoon), tex = m.pbrMetallicRoughness.baseColorTexture;
      if (s.shade !== s.raw.shade) mt.shadeColorFactor = (m.pbrMetallicRoughness.baseColorFactor ?? [1, 1, 1]).slice(0, 3).map(v => v * s.shade);
      if (s.bytes && mt.shadeMultiplyTexture && mt.shadeMultiplyTexture.index === oldTex) mt.shadeMultiplyTexture.index = tex.index;
      ext.add('VRMC_materials_mtoon');
    } else if (s.shading === 'mtoon') {
      const base = m.pbrMetallicRoughness.baseColorFactor ?? [1, 1, 1, 1], tex = m.pbrMetallicRoughness.baseColorTexture;
      m.extensions.VRMC_materials_mtoon = { specVersion: '1.0', transparentWithZWrite: false, renderQueueOffsetNumber: 0, shadeColorFactor: base.slice(0, 3).map(v => v * s.shade), ...(tex && { shadeMultiplyTexture: { index: tex.index } }), shadingShiftFactor: -0.05, shadingToonyFactor: 0.95, giEqualizationFactor: 0.9, outlineWidthMode: 'none' };
      ext.add('VRMC_materials_mtoon');
    }
    if (s.look && s.shading !== 'unlit') writeLook(m, s.look, readLook(doc.json.materials[i]), ext);
    if (s.maps && s.shading !== 'unlit') {
      const { normal, glow } = s.maps; if (normal.bytes) m.normalTexture = { scale: normal.scale, ...m.normalTexture, index: embed(normal, i) }; if (glow.bytes) m.emissiveTexture = { ...m.emissiveTexture, index: embed(glow, i) };
    }
    if (s.maps?.glow.file && !s.maps.glow.bytes && !m.emissiveTexture) delete m.emissiveFactor; // 発光の画像が見つからないまま光らせると、全体が光ってしまう
    if (!Object.keys(m.extensions).length) delete m.extensions;
  });
  // サムネイル。元の画像がほかで使われていなければ、その場所を置き換える
  let thumb = meta.thumbnailImage;
  if (thumbnail?.bytes) {
    const mimeType = imageMime(thumbnail.bytes); if (!mimeType) throw new Error('サムネイルにはPNGかJPEGを指定してください'); json.images ??= [];
    if (thumb === undefined || json.textures?.some(t => t.source === thumb)) thumb = json.images.length; json.images[thumb] = { name: 'thumbnail', mimeType, bufferView: w.view(thumbnail.bytes) };
  }
  // 表情
  const expr = e => ({ ...(e.binds.length && { morphTargetBinds: e.binds.map(b => ({ node: b.node, index: b.index, weight: b.weight })) }), ...e.extra, isBinary: e.isBinary, overrideBlink: e.overrideBlink, overrideLookAt: e.overrideLookAt, overrideMouth: e.overrideMouth });
  const preset = {}, custom = {};
  for (const [k, e] of Object.entries(expressions)) if (e.custom) custom[k] = expr(e); else if (e.binds.length || e.extra) preset[k] = expr(e);
  // 視線の基準点：両目の中点（なければ頭の少し前）を、頭ボーンからのモデル空間オフセットで表す
  const wm = worldMatrices(json), head = M.position(wm[map.head] ?? M.ident());
  const eyes = [map.leftEye, map.rightEye].filter(i => wm[i]).map(i => M.position(wm[i]));
  const offsetFromHeadBone = lookAt.raw?.offset ?? (eyes.length === 2 ? [0, 1, 2].map(k => (eyes[0][k] + eyes[1][k]) / 2 - head[k]) : [0, 0.06, 0]);
  const bone = lookAt.type === 'bone', range = v => ({ inputMaxValue: 90, outputScale: bone ? v : 1 });
  const look = (name, k) => lookAt.raw?.type === lookAt.type && lookAt.raw[k] === lookAt[k] && lookAt.raw.ranges[name] ? { [name]: structuredClone(lookAt.raw.ranges[name]) } : { [name]: range(lookAt[k]) };
  const items = k => meta.raw?.[k]?.text === meta[k] ? meta.raw[k].value : lines(meta[k]); // 変えていなければ、読み込んだ配列をそのまま使う
  const text = {}; for (const k of ['version', 'copyrightInformation', 'contactInformation', 'thirdPartyLicenses', 'otherLicenseUrl']) if (meta[k]?.trim()) text[k] = meta[k].trim();
  const flags = {}; for (const k of ['avatarPermission', 'commercialUsage', 'creditNotation', 'modification', 'allowRedistribution', 'allowExcessivelyViolentUsage', 'allowExcessivelySexualUsage', 'allowPoliticalOrReligiousUsage', 'allowAntisocialOrHateUsage']) flags[k] = meta[k];
  json.extensions = { ...json.extensions, VRMC_vrm: {
    specVersion: '1.0',
    meta: { name: meta.name.trim(), authors: items('authors'), ...text, ...(items('references').length && { references: items('references') }), ...(thumb !== undefined && { thumbnailImage: thumb }), licenseUrl: LICENSE_URL, ...flags },
    humanoid: { humanBones: Object.fromEntries(Object.entries(map).map(([k, node]) => [k, { node }])) },
    firstPerson: { meshAnnotations: json.nodes.flatMap((n, node) => n.mesh === undefined ? [] : [{ node, type: firstPerson?.get(node) ?? 'auto' }]) },
    lookAt: { offsetFromHeadBone, type: lookAt.type, ...look('rangeMapHorizontalInner', 'horizontal'), ...look('rangeMapHorizontalOuter', 'horizontal'), ...look('rangeMapVerticalDown', 'vertical'), ...look('rangeMapVerticalUp', 'vertical') },
    expressions: { ...(Object.keys(preset).length && { preset }), ...(Object.keys(custom).length && { custom }) },
  } };
  const springBone = buildSprings(json, springs, wm, colliders, map);
  if (springBone) { json.extensions.VRMC_springBone = springBone; ext.add('VRMC_springBone'); if (springBone.colliders?.some(c => c.extensions?.[EXTENDED])) ext.add(EXTENDED); }
  ext.add('VRMC_vrm'); json.extensionsUsed = [...ext];
  return w.finish();
}
