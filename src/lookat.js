// 視線。書き出す設定と、プレビューで目を動かす計算をまとめる。角度は度で、yaw は +がモデルの左、pitch は +が下。
import * as M from './math.js';
import { worldMatrices } from './pose.js';

// 基準点の初期値は両目の中点（なければ頭の少し上）。頭ボーンのローカル座標で表す
export function autoOffset(json, map) {
  const wm = worldMatrices(json), head = wm[map.head] ?? M.ident(), eyes = [map.leftEye, map.rightEye].filter(i => wm[i]).map(i => M.position(wm[i])), c = M.position(head);
  return M.point(M.invert(head), eyes.length === 2 ? eyes[0].map((v, k) => (v + eyes[1][k]) / 2) : [c[0], c[1] + 0.06, c[2]]);
}
// 画面では、頭ボーンの位置から見たモデル空間の向きで編集する
const headOf = (json, map) => worldMatrices(json)[map.head] ?? M.ident();
export const toModel = (json, map, offset) => { const m = headOf(json, map); return M.sub(M.point(m, offset), M.position(m)); };
export const toHead = (json, map, v) => { const m = headOf(json, map); return M.point(M.invert(m), M.position(m).map((c, k) => c + v[k])); };

export function lookAtOf(json, map, lookAt) {
  const offsetFromHeadBone = lookAt.offset ?? lookAt.raw?.offset ?? autoOffset(json, map);
  // 読み込んだ値は、画面で変えた項目だけを上書きする
  const { raw } = lookAt, kept = k => raw?.type === lookAt.type && raw[k] === lookAt[k];
  const look = (name, k) => { const r = raw?.ranges[name], i = k + 'Input'; return { [name]: { ...structuredClone(r ?? {}), ...(!(r && kept(i)) && { inputMaxValue: lookAt[i] ?? 90 }), ...(!(r && kept(k)) && { outputScale: lookAt.type === 'bone' ? lookAt[k] : 1 }) } }; };
  return { offsetFromHeadBone, type: lookAt.type, ...look('rangeMapHorizontalInner', 'horizontal'), ...look('rangeMapHorizontalOuter', 'horizontal'), ...look('rangeMapVerticalDown', 'vertical'), ...look('rangeMapVerticalUp', 'vertical') };
}
const DEG = 180 / Math.PI;
export function aim(from, to) { const [x, y, z] = M.sub(to, from); const deg = r => Math.round(r * DEG * 1e4) / 1e4 || 0; return { yaw: deg(Math.atan2(x, z)), pitch: deg(Math.atan2(-y, Math.hypot(x, z))) }; } // 計算の誤差で、正面なのに動いているとみなさないよう丸める
const mapped = (r, v) => { const a = Math.abs(v), max = Math.max(0.001, r?.inputMaxValue ?? 90); return Math.min(a, max) / max * (r?.outputScale ?? 1); };

// 目のボーンの角度
export function eyeAngles(look, yaw, pitch) {
  const outer = Math.sign(yaw) * mapped(look.rangeMapHorizontalOuter, yaw), inner = Math.sign(yaw) * mapped(look.rangeMapHorizontalInner, yaw), p = pitch > 0 ? mapped(look.rangeMapVerticalDown, pitch) : -mapped(look.rangeMapVerticalUp, pitch);
  return { leftEye: { yaw: yaw > 0 ? outer : inner, pitch: p }, rightEye: { yaw: yaw > 0 ? inner : outer, pitch: p } };
}
export const eyeQuat = ({ yaw, pitch }) => { const a = yaw / DEG / 2, b = pitch / DEG / 2; return M.qmul([0, Math.sin(a), 0, Math.cos(a)], [Math.sin(b), 0, 0, Math.cos(b)]); };

// 視線の表情の強さ
export const LOOKS = ['lookUp', 'lookDown', 'lookLeft', 'lookRight'];
export const lookWeights = (look, yaw, pitch) => Object.fromEntries([[yaw > 0 ? 'lookLeft' : 'lookRight', mapped(look.rangeMapHorizontalOuter, yaw)], [pitch > 0 ? 'lookDown' : 'lookUp', mapped(pitch > 0 ? look.rangeMapVerticalDown : look.rangeMapVerticalUp, pitch)]].map(([k, v]) => [k, Math.min(1, v)]).filter(x => x[1]));
export const lookBinds = (expressions, weights) => Object.entries(weights).flatMap(([k, v]) => { const e = expressions[k], w = e?.isBinary ? +(v > 0.5) : v; return (e?.binds ?? []).map(b => ({ ...b, weight: b.weight * w })); });

// プレビューに重ねる線。基準点から入力の方向へ実線（長さは reach）、目のボーンから実際に向く方向へ点線を引く。値は [x, y, z, r, g, b] の並び
export const INPUT = [1, 0.55, 0.1], ACTUAL = [0.2, 0.85, 1];
export function guide(look, world, map, yaw, pitch, length, reach = length) {
  const lines = [], points = [], head = world[map.head]; if (!head) return { lines, points };
  const line = (a, b, c) => lines.push(...a, ...c, ...b, ...c), to = (o, a, l) => { const d = M.dir(M.qmat(eyeQuat(a)), [0, 0, l]); return o.map((v, k) => v + d[k]); };
  const o = M.point(head, look.offsetFromHeadBone), tip = to(o, { yaw, pitch }, reach); line(o, tip, INPUT); points.push(...o, ...INPUT, ...tip, ...INPUT);
  for (const k of [0, 1, 2]) { const s = [0, 0, 0]; s[k] = length * 0.06; line(M.sub(o, s), o.map((v, i) => v + s[i]), INPUT); } // 基準点の十字
  if (look.type === 'bone') for (const [k, a] of Object.entries(eyeAngles(look, yaw, pitch))) if (world[map[k]]) { const e = M.position(world[map[k]]), N = 12; for (let i = 0; i < N; i++) line(to(e, a, length * i / N), to(e, a, length * (i + 0.55) / N), ACTUAL); }
  return { lines, points };
}
