// 両目を閉じるモーフを左右に分け、片目ずつのモーフを作る。左と右を足すと、元のモーフと同じ動きになる
import { msg } from './i18n.js';
import { BinWriter, readAccessor } from './glb.js';
import { listMorphs } from './expressions.js';
import { worldMatrices } from './pose.js';
import * as M from './math.js';

const SOFT = 0.1; // 中央のつなぎ目の幅。動く範囲の片側に対する割合
const ONE_SIDE = 0.95; // 動きの偏りがこれを超えるモーフは、初めから片目用とみなす

// モデル空間での左方向への距離を返す関数。顔の中心は両目の中点（なければ頭）
function sideOf(json, map) {
  const world = worldMatrices(json), at = b => world[map[b]] && M.position(world[map[b]]), pair = b => { const l = at('left' + b), r = at('right' + b); return l && r && Math.hypot(...M.sub(l, r)) > 1e-6 ? [l, r] : null; };
  const eyes = pair('Eye'), [l, r] = eyes ?? pair('UpperArm') ?? pair('UpperLeg') ?? [[1, 0, 0], [0, 0, 0]], axis = M.norm(M.sub(l, r)), center = eyes ? l.map((v, k) => (v + r[k]) / 2) : at('head') ?? [0, 0, 0];
  return { world, side: p => M.dot(M.sub(p, center), axis) };
}
// 動く頂点ごとの、左側の割合（0〜1）と、動きの量の左への偏り
function measure(doc, map, node, index) {
  const { json } = doc, n = json.nodes[node], { world, side } = sideOf(json, map), skin = n.skin === undefined ? null : json.skins[n.skin], own = world[node] ?? M.ident(), prims = []; let reach = 0;
  const ibm = skin?.inverseBindMatrices === undefined ? null : readAccessor(doc, skin.inverseBindMatrices), joints = skin?.joints.map((j, i) => M.mul(world[j] ?? M.ident(), ibm ? ibm.subarray(i * 16, i * 16 + 16) : M.ident()));
  for (const { attributes: a, targets } of json.meshes[n.mesh].primitives) {
    const x = new Map(), t = targets?.[index]; prims.push(x); if (t?.POSITION === undefined) continue;
    const D = readAccessor(doc, t.POSITION), P = readAccessor(doc, a.POSITION), J = joints && a.JOINTS_0 !== undefined ? readAccessor(doc, a.JOINTS_0) : null, W = J && readAccessor(doc, a.WEIGHTS_0);
    for (let v = 0; v < D.length / 3; v++) {
      const move = Math.hypot(D[v * 3], D[v * 3 + 1], D[v * 3 + 2]); if (move < 1e-7) continue; const p = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]; let q = [0, 0, 0], sum = 0;
      if (J) for (let k = v * 4; k < v * 4 + 4; k++) if (W[k] > 0) { sum += W[k]; M.point(joints[J[k]], p).forEach((c, i) => { q[i] += c * W[k]; }); }
      const s = side(sum ? q.map(c => c / sum) : M.point(own, p)); x.set(v, { s, move }); reach = Math.max(reach, Math.abs(s));
    }
  }
  let left = 0, total = 0; const soft = reach * SOFT || 1;
  for (const x of prims) for (const [v, { s, move }] of x) { const r = Math.max(0, Math.min(1, 0.5 + s / (2 * soft))); x.set(v, r); left += r * move; total += move; }
  return { prims, share: total ? left / total : null };
}
// state.doc のメッシュに、左右に分けたモーフを足して番号を返す。同じモーフを分けたことがあれば、それを使う
export function splitMorph(state, { node, index }, { prims } = measure(state.doc, state.map, node, index)) {
  const { doc } = state, { json } = doc, mi = json.nodes[node].mesh, mesh = json.meshes[mi], done = state.splits.find(s => json.nodes[s.node].mesh === mi && s.index === index); if (done) return done;
  const names = listMorphs(json).filter(m => m.node === node).map(m => m.name), w = new BinWriter(json, doc.bin), made = new Map(), first = names.length;
  mesh.primitives.forEach((p, i) => { if (!p.targets) return; const src = p.targets[index];
    for (const left of [true, false]) p.targets.push(Object.fromEntries(Object.entries(src).map(([k, acc]) => {
      const key = [left, acc, src.POSITION, p.attributes.POSITION, p.attributes.JOINTS_0, p.attributes.WEIGHTS_0].join(); // 頂点を共有する primitive では、データも共有する
      if (!made.has(key)) { const D = readAccessor(doc, acc), ix = [], values = []; for (const [v, r] of prims[i]) { const f = left ? r : 1 - r, d = [D[v * 3] * f, D[v * 3 + 1] * f, D[v * 3 + 2] * f]; if (d.some(Boolean)) { ix.push(v); values.push(...d); } } made.set(key, w.sparseVec3(D.length / 3, ix, new Float32Array(values))); }
      return [k, made.get(key)]; }))); });
  names.push(`${names[index]}_left`, `${names[index]}_right`); const own = mesh.primitives.filter(p => p.extras?.targetNames); for (const p of own) p.extras.targetNames = [...names];
  if (mesh.extras?.targetNames || !own.length) mesh.extras = { ...mesh.extras, targetNames: names };
  for (const o of [mesh, ...json.nodes.filter(n => n.mesh === mi)]) if (o.weights) o.weights = [...o.weights, 0, 0];
  doc.bin = w.finish().bin; const split = { node, index, left: first, right: first + 1 }; state.splits.push(split); return split;
}
export const missingWinks = ({ expressions: e }) => e.blink?.binds.length ? ['blinkLeft', 'blinkRight'].filter(k => !e[k]?.binds.length && !e[k]?.extra) : [];
// 「両目」のモーフから、割り当てのない「左目」「右目」を作る。作った表情の名前を返す
export function splitBlink(state) {
  const { expressions } = state, names = missingWinks(state), out = { blinkLeft: [], blinkRight: [] }, parts = expressions.blink.binds.map(b => ({ b, m: measure(state.doc, state.map, b.node, b.index) })).filter(x => x.m.share !== null);
  const both = parts.filter(({ m }) => m.share <= ONE_SIDE && m.share >= 1 - ONE_SIDE), has = (left) => both.length || parts.some(({ m }) => left ? m.share > ONE_SIDE : m.share < 1 - ONE_SIDE); // 途中で失敗して半端に残らないよう、先に確かめる
  if (!has(true) || !has(false)) throw new Error(msg('「両目」のモーフが片側しか動かさないため、左右に分けられません'));
  for (const { b, m } of parts) {
    if (!both.some(x => x.b === b)) { out[m.share > 0.5 ? 'blinkLeft' : 'blinkRight'].push({ ...b }); continue; } // 片目用のモーフは、そのまま使う
    const s = splitMorph(state, b, m); out.blinkLeft.push({ ...b, index: s.left }); out.blinkRight.push({ ...b, index: s.right });
  }
  for (const k of names) expressions[k].binds = out[k]; return names;
}
