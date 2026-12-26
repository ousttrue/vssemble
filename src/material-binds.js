// 表情による素材の変化（materialColorBinds / textureTransformBinds）。値は仕様どおり、色は線形、テクスチャは glTF の UV（左上が原点）で持つ
const MTOON = 'VRMC_materials_mtoon', TRANSFORM = 'KHR_texture_transform';
const mtoon = m => m.extensions?.[MTOON], rgb = (o, k, d) => ({ get: m => [...(o(m)?.[k] ?? d), 1], set: (m, v) => { o(m)[k] = v.slice(0, 3); } });
// 仕様の種類 → 表示名と、対応する glTF の値
export const COLOR_TYPES = {
  color: { label: '基本色', get: m => { const c = m.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1]; return [...c.slice(0, 3), c[3] ?? 1]; }, set: (m, v) => { (m.pbrMetallicRoughness ??= {}).baseColorFactor = v; } },
  emissionColor: { label: '発光', ...rgb(m => m, 'emissiveFactor', [0, 0, 0]) }, shadeColor: { label: '影の色', ...rgb(mtoon, 'shadeColorFactor', [1, 1, 1]) }, matcapColor: { label: 'MatCap', ...rgb(mtoon, 'matcapFactor', [1, 1, 1]) },
  rimColor: { label: 'リムライト', ...rgb(mtoon, 'parametricRimColorFactor', [0, 0, 0]) }, outlineColor: { label: '輪郭線', ...rgb(mtoon, 'outlineColorFactor', [0, 0, 0]) },
};
// その素材で効く種類
export const usableTypes = m => mtoon(m) ? Object.keys(COLOR_TYPES).filter(k => k !== 'matcapColor' || mtoon(m).matcapTexture) : m.extensions?.KHR_materials_unlit ? ['color'] : ['color', 'emissionColor'];
export const colorOf = (m, type) => COLOR_TYPES[type].get(m);
// UV で読むテクスチャすべて。MatCap は UV を使わないので含まない
const textures = m => [m.pbrMetallicRoughness?.baseColorTexture, m.pbrMetallicRoughness?.metallicRoughnessTexture, m.normalTexture, m.occlusionTexture, m.emissiveTexture, ...['shadeMultiplyTexture', 'shadingShiftTexture', 'rimMultiplyTexture', 'outlineWidthMultiplyTexture', 'uvAnimationMaskTexture'].map(k => mtoon(m)?.[k])].filter(Boolean);
export const hasTexture = m => textures(m).length > 0;
const uvOf = t => { const x = t?.extensions?.[TRANSFORM]; return { scale: [...x?.scale ?? [1, 1]], offset: [...x?.offset ?? [0, 0]] }; };
export const transformOf = m => uvOf(textures(m)[0]);

// 表情と強さから、効いている変化を集める
export const materialEffects = (expressions, weights) => Object.entries(weights).flatMap(([k, v]) => { const e = expressions[k], weight = e?.isBinary ? +(v > 0.5) : v; return weight && (e?.colorBinds?.length || e?.uvBinds?.length) ? [{ colorBinds: e.colorBinds ?? [], uvBinds: e.uvBinds ?? [], weight }] : []; });
// 変化を当てた素材を返す。どちらも「元の値 +（目標 − 元の値）× 強さ」の合計。元の materials は変えず、変わらない素材は同じものを返す
export function applyEffects(materials = [], effects) {
  const out = [...materials], edit = i => out[i] === materials[i] ? out[i] = structuredClone(materials[i]) : out[i];
  const mix = (now, base, to, w) => now.map((v, k) => v + (to[k] - base[k]) * w);
  for (const { colorBinds, uvBinds, weight } of effects) {
    for (const b of colorBinds) { const base = materials[b.material]; if (!base || !usableTypes(base).includes(b.type)) continue; const t = COLOR_TYPES[b.type], m = edit(b.material); t.set(m, mix(t.get(m), t.get(base), b.targetValue, weight)); }
    for (const b of uvBinds) { if (!materials[b.material]) continue; const base = textures(materials[b.material]).map(uvOf);
      textures(edit(b.material)).forEach((t, i) => { const now = uvOf(t); (t.extensions ??= {})[TRANSFORM] = { ...t.extensions[TRANSFORM], scale: mix(now.scale, base[i].scale, b.scale, weight), offset: mix(now.offset, base[i].offset, b.offset, weight) }; }); }
  }
  for (const [i, m] of out.entries()) if (m !== materials[i]) for (const t of Object.values(COLOR_TYPES)) { const v = t.get(m); if (v.some(x => x < 0 || x > 1)) t.set(m, v.map(x => Math.max(0, Math.min(1, x)))); } // 重ねがけで範囲を超えた分は切る
  return out;
}

// 読み込んだ設定を確かめる。使えないものは除いて、数を返す
const nums = (v, n) => Array.isArray(v) && v.length === n && v.every(Number.isFinite);
export function readBinds(json, e) {
  const list = v => Array.isArray(v) ? v : [], known = b => json.materials?.[b?.material] !== undefined, src = [list(e.materialColorBinds), list(e.textureTransformBinds)];
  const colorBinds = structuredClone(src[0].filter(b => known(b) && Object.hasOwn(COLOR_TYPES, b.type) && nums(b.targetValue, 4)));
  const uvBinds = src[1].filter(b => known(b) && [b.scale, b.offset].every(v => v === undefined || nums(v, 2))).map(b => ({ ...structuredClone(b), scale: [...b.scale ?? [1, 1]], offset: [...b.offset ?? [0, 0]] }));
  return { colorBinds, uvBinds, lost: src[0].length + src[1].length - colorBinds.length - uvBinds.length };
}
