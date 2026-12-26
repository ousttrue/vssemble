// 初期姿勢（レスト姿勢）の検査と補正。inverseBindMatrix は変えずノードの回転だけを直す。
import * as M from './math.js';
import { parentMap } from './humanoid.js';
export function worldMatrices(json) {
  const out = []; const walk = (i, p) => { out[i] = M.mul(p, M.nodeMatrix(json.nodes[i])); json.nodes[i].children?.forEach(c => walk(c, out[i])); };
  (json.scenes?.[json.scene ?? 0]?.nodes ?? []).forEach(i => walk(i, M.ident())); return out;
}
// 初期姿勢に、ノードごとの回転を加えたワールド行列。rotations は「ノード → 初期姿勢でのモデル空間の軸で表した回転」で、軸は祖先の回転について動く
// root は全体の回転。adjust(ノード, 行列) を渡すと、親から順に行列を差し替える（揺れの計算用）
export function posedWorlds(json, rotations, root = [0, 0, 0, 1], adjust) {
  const out = [], walk = (i, p, turn) => { // turn は、ここまでに加えた回転の合計
    let m = M.mul(p, M.nodeMatrix(json.nodes[i])); const q = rotations.get(i);
    if (q) { const c = M.position(m); m = M.mulAll(M.translation(c), M.qmat(M.qmul(M.qmul(turn, q), M.qinv(turn))), M.translation(c.map(v => -v)), m); turn = M.qmul(turn, q); }
    if (adjust) m = adjust(i, m); out[i] = m; json.nodes[i].children?.forEach(c => walk(c, m, turn)); };
  json.scenes[json.scene ?? 0].nodes.forEach(i => walk(i, M.qmat(root), root)); return out;
}
const LIMBS = ['left', 'right'].flatMap(s => { const x = s === 'left' ? 1 : -1; return [
  [s + 'UpperArm', s + 'LowerArm', [x, 0, 0]], [s + 'LowerArm', s + 'Hand', [x, 0, 0]], [s + 'UpperLeg', s + 'LowerLeg', [0, -1, 0]], [s + 'LowerLeg', s + 'Foot', [0, -1, 0]]]; });
const facing = (map, w) => { const a = map.leftUpperArm ?? map.leftUpperLeg, b = map.rightUpperArm ?? map.rightUpperLeg; return a === undefined || b === undefined || !w[a] || !w[b] ? null : M.norm(M.sub(M.position(w[a]), M.position(w[b]))); };
export function inspectPose(json, map) {
  const w = worldMatrices(json), f = facing(map, w), angles = {};
  const backward = !!f && f[0] < -0.5;
  for (const [a, b, d] of LIMBS) if (w[map[a]] && w[map[b]]) {
    const v = M.norm(M.sub(M.position(w[map[b]]), M.position(w[map[a]]))), t = backward ? [-d[0], d[1], d[2]] : d;
    angles[a] = Math.acos(Math.max(-1, Math.min(1, M.dot(v, t)))) * 180 / Math.PI;
  }
  const ys = [map.leftFoot, map.rightFoot].filter(i => w[i]).map(i => w[i][13]);
  return { backward, sideways: !!f && Math.abs(f[0]) <= 0.5, angles, headY: w[map.head]?.[13] ?? null, footY: ys.length ? Math.min(...ys) : null };
}
function setWorldRotation(json, i, parentWorld, q) {
  const n = json.nodes[i]; if (n.matrix) { const m = n.matrix; n.translation = M.position(m); n.scale = [0, 4, 8].map(k => Math.hypot(m[k], m[k+1], m[k+2])); delete n.matrix; }
  n.rotation = M.qnorm(M.qmul(M.qinv(M.matQuat(parentWorld)), q));
}
export function toTPose(json, map, threshold = 1) {
  if (inspectPose(json, map).backward) turnAround(json);
  const parent = parentMap(json);
  for (const [a, b, d] of LIMBS) {
    if (map[a] === undefined || map[b] === undefined) continue;
    const w = worldMatrices(json), v = M.sub(M.position(w[map[b]]), M.position(w[map[a]]));
    if (Math.acos(Math.min(1, M.dot(M.norm(v), d))) * 180 / Math.PI < threshold) continue;
    setWorldRotation(json, map[a], w[parent[map[a]]] ?? M.ident(), M.qmul(M.qbetween(v, d), M.matQuat(w[map[a]])));
  }
}
export function turnAround(json) {
  const r = [0, 1, 0, 0];
  for (const i of json.scenes[json.scene ?? 0].nodes) {
    const n = json.nodes[i]; if (n.skin !== undefined && !n.children) continue;
    if (n.matrix) { n.matrix = M.mul(M.qmat(r), n.matrix); continue; }
    n.rotation = M.qmul(r, n.rotation ?? [0, 0, 0, 1]); if (n.translation) n.translation = M.dir(M.qmat(r), n.translation);
  }
}
