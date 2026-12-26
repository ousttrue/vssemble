// マッスル：ボーンごとの1軸の回転角（度）。すべて 0° が VRM 1.0 の T-Pose。プレビューでの確認に使う
// 軸、合成順、可動域は synkai.default/0.1 に合わせる（https://github.com/ousttrue/vrm_muscles/blob/master/tpose_muscle/SYNKAI_tpose_muscles.md）
import * as M from './math.js';

const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1], neg = a => a.map(v => -v || 0), THUMB = [Math.SQRT1_2, 0, -Math.SQRT1_2];
// [名前, 軸, 最小, 最大, 日本語, 正の向き]。外側から順に並べる。軸は T-Pose のモデル空間（右手系）で、左側だけを書く
const trunk = (f0, f1, l, r, words = ['前屈', '左へ側屈']) => [['flexion', X, f0, f1, '前屈', words[0]], ['lateral', neg(Z), -l, l, '左側屈', words[1]], ['rotation', Y, -r, r, '左回旋', '左を向く']];
const curl = (min, max, axis = neg(Z)) => ['curl', axis, min, max, '屈曲', '掌側へ曲げる'], spread = (axis, min, max, word = '中指から離れる') => ['spread', axis, min, max, '外転', word], NECK = ['うつむく', '左へ傾ける'];
const CENTER = { spine: trunk(-30, 40, 30, 30), chest: trunk(-20, 20, 20, 20), upperChest: trunk(-15, 15, 15, 15), neck: trunk(-40, 40, 30, 40, NECK), head: trunk(-40, 40, 30, 40, NECK) };
const SIDE = {
  Shoulder: [['elevation', Z, -15, 30, '挙上', '肩をすくめる'], ['protraction', neg(Y), -15, 15, '前方突出', '肩を前へ出す']],
  UpperArm: [['abduction', Z, -85, 90, '外転', '腕を上げる'], ['flexion', neg(Y), -60, 135, '屈曲', '腕を前へ振る'], ['twist', X, -90, 90, '内旋', '内側へひねる']],
  LowerArm: [['flexion', neg(Y), 0, 150, '屈曲', '肘を曲げる'], ['twist', X, -90, 90, '回内', '親指が下へ']],
  Hand: [['flexion', neg(Z), -70, 80, '掌屈', '掌側へ曲げる'], ['deviation', neg(Y), -30, 20, '橈屈', '親指側へ倒す']],
  ThumbMetacarpal: [spread(neg(Y), -20, 40, '人差し指から離れる'), curl(-20, 50, THUMB)], ThumbProximal: [curl(-10, 60, THUMB)], ThumbDistal: [curl(-10, 80, THUMB)],
  ...Object.fromEntries([['Index', neg(Y), 20], ['Middle', neg(Y), 20, '親指側へ'], ['Ring', Y, 20], ['Little', Y, 35]].flatMap(([f, axis, max, word]) => [[f + 'Proximal', [spread(axis, -20, max, word), curl(-30, 90)]], [f + 'Intermediate', [curl(-10, 110)]], [f + 'Distal', [curl(-20, 90)]]])),
  UpperLeg: [['flexion', neg(X), -30, 120, '屈曲', '脚を前へ上げる'], ['abduction', Z, -20, 60, '外転', '脚を外へ開く'], ['twist', neg(Y), -45, 45, '内旋', 'つま先が内へ']],
  LowerLeg: [['flexion', X, 0, 150, '屈曲', '膝を曲げる'], ['twist', neg(Y), -20, 20, '内旋', 'つま先が内へ']],
  Foot: [['dorsiflexion', neg(X), -50, 30, '背屈', 'つま先を上げる'], ['inversion', neg(Z), -20, 35, '内反', '足裏を内側へ向ける']],
  Toes: [['flexion', X, -40, 30, '屈曲', '指を曲げる']],
};
const build = (bone, list, right) => [bone, list.map(([name, axis, min, max, label, positive]) => ({ key: `${bone}.${name}`, name, axis: right ? [axis[0], -axis[1] || 0, -axis[2] || 0] : axis, min, max, label, positive }))]; // 回転軸は擬ベクトルなので、左右の鏡映では y と z が反転する
// ボーン名 → マッスルの列。hips、目、あごにはない
export const MUSCLES = new Map([...Object.entries(CENTER).map(([b, l]) => build(b, l)), ...Object.entries(SIDE).flatMap(([b, l]) => [build('left' + b, l), build('right' + b, l, true)])]);

// -1〜1 の値と度の換算。0 は必ず 0°（T-Pose）
export const toDegrees = (m, n) => (n < 0 ? -m.min : m.max) * Math.max(-1, Math.min(1, n)) || 0;
export const toRatio = (m, deg) => { const side = deg < 0 ? -m.min : m.max; return side ? Math.max(-1, Math.min(1, deg / side)) : 0; };
// values（key → 度）から、T-Pose を基準にしたボーンの回転を求める。内側の軸は、外側の回転について動く
export const muscleRotation = (bone, values) => (MUSCLES.get(bone) ?? []).reduce((q, { key, axis }) => { const a = (values.get(key) ?? 0) * Math.PI / 360, s = Math.sin(a); return a ? M.qmul(q, [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(a)]) : q; }, [0, 0, 0, 1]);
