// 輪郭線、リムライト、発光。glTF の材質 ↔ 画面で編集する値（look）。色は仕様どおり線形で持つ
const within = (lo, hi) => v => Number.isFinite(v) && v >= lo && v <= hi, color = v => Array.isArray(v) && v.length === 3 && v.every(within(0, 1));
// 項目ごとの正しい値。設定ファイルの検証にも使う
export const LOOK = { outlineMode: v => ['none', 'worldCoordinates', 'screenCoordinates'].includes(v), outlineWidth: within(0, 1), outlineColor: color, outlineMix: within(0, 1), rimColor: color, rimPower: within(0, 100), rimLift: within(-1, 1), glowColor: color, glowStrength: within(0, 1000) };
const MTOON = { outlineMode: ['outlineWidthMode', 'none'], outlineWidth: ['outlineWidthFactor', 0], outlineColor: ['outlineColorFactor', [0, 0, 0]], outlineMix: ['outlineLightingMixFactor', 1], rimColor: ['parametricRimColorFactor', [0, 0, 0]], rimPower: ['parametricRimFresnelPowerFactor', 5], rimLift: ['parametricRimLiftFactor', 0] }; // [MToon 1.0 の名前, 仕様の既定値]
// 名前で画像を結び付ける枠。素材そのものが基本色の枠を兼ねる
export const slots = m => [m, ...Object.values(m.maps ?? {})];
const STRENGTH = 'KHR_materials_emissive_strength';

export function readLook(m) {
  const mt = m.extensions?.VRMC_materials_mtoon ?? {}, pick = (k, v, d) => structuredClone(LOOK[k](v) ? v : d);
  return { ...Object.fromEntries(Object.entries(MTOON).map(([k, [name, d]]) => [k, pick(k, mt[name], d)])), glowColor: pick('glowColor', m.emissiveFactor, [0, 0, 0]), glowStrength: pick('glowStrength', m.extensions?.[STRENGTH]?.emissiveStrength, 1) };
}
// old（読み込んだときの値）から変えた項目だけを m に書く
export function writeLook(m, look, old, used) {
  const changed = k => JSON.stringify(look[k]) !== JSON.stringify(old[k]), mt = m.extensions?.VRMC_materials_mtoon;
  if (mt) for (const [k, [name]] of Object.entries(MTOON)) if (changed(k)) mt[name] = structuredClone(look[k]);
  if (changed('glowColor')) m.emissiveFactor = [...look.glowColor];
  if (changed('glowStrength')) { m.extensions ??= {}; if (look.glowStrength === 1) delete m.extensions[STRENGTH]; else { m.extensions[STRENGTH] = { emissiveStrength: look.glowStrength }; used.add(STRENGTH); } }
}
export const toHex = c => '#' + c.map(v => Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255).toString(16).padStart(2, '0')).join('');
export const fromHex = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
// 素材 from の輪郭線・リムライト・発光（group）を、使えるほかの素材にも写す。写した数を返す
const usable = (m, group) => m.shading === 'mtoon' || (group === 'glow' && m.shading === 'pbr');
export const sharesLook = (materials, from, group) => materials.filter(m => m !== from && usable(m, group));
export function shareLook(materials, from, group) {
  const to = sharesLook(materials, from, group), keys = Object.keys(LOOK).filter(k => k.startsWith(group));
  for (const m of to) for (const k of keys) m.look[k] = structuredClone(from.look[k]); return to.length;
}
