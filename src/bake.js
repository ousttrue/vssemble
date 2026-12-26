// モーフを動かした形を、メッシュの元の形として固定する。state.doc は変えず、組み立てるとき（compose）に頂点へ書き込む
// state.baked は [{ node, index, weight }]。固定すると、初期ウェイトも形に含めて、すべてのモーフが 0 の状態になる
import { BinWriter, readAccessor } from './glb.js';
import { listMorphs } from './expressions.js';
import * as M from './math.js';

// 確認画面での値（モーフ → ウェイト）を、固定した値に加える。モーフの差分は変わらないので、重ねて固定しても足し算でよい
export function bakeMorphs(state, values) {
  const first = !state.baked.length, at = new Map(state.baked.map(b => [`${b.node}:${b.index}`, b]));
  for (const m of listMorphs(state.doc.json)) {
    const v = [...values].find(([k]) => k.node === m.node && k.index === m.index)?.[1] ?? (first ? m.initial : 0), key = `${m.node}:${m.index}`, weight = Math.round(((at.get(key)?.weight ?? 0) + v) * 1e4) / 1e4;
    if (weight || m.initial) at.set(key, { node: m.node, index: m.index, weight }); else at.delete(key);
  }
  state.baked = [...at.values()];
}

// 固定を取り消し、同じ形になるスライダーの値（`node:index` → ウェイト）を返す。固定したあとに動かした分も加える
export function unbakeMorphs(state, values) {
  const out = new Map(state.baked.map(b => [`${b.node}:${b.index}`, b.weight])); for (const [m, v] of values) { const k = `${m.node}:${m.index}`; out.set(k, Math.round(((out.get(k) ?? 0) + v) * 1e4) / 1e4); }
  state.baked = []; return out;
}

// 面の向きの変化に合わせて、元の法線を回す。同じ位置で同じ向きの頂点（UV や素材の継ぎ目）は、まとめて扱う
function turnNormals(prims) {
  const groups = new Map(), ids = prims.map(({ P, N }) => Array.from({ length: P.length / 3 }, (_, v) => { const k = v * 3, key = [P[k], P[k + 1], P[k + 2], Math.round(N[k] * 50), Math.round(N[k + 1] * 50), Math.round(N[k + 2] * 50)].join(); let g = groups.get(key); if (!g) groups.set(key, g = { from: [0, 0, 0], to: [0, 0, 0], size: 0, moved: false }); return g; }));
  const face = (A, a, b, c) => { const p = i => [A[i * 3], A[i * 3 + 1], A[i * 3 + 2]], o = p(a); return M.cross(M.sub(p(b), o), M.sub(p(c), o)); };
  prims.forEach(({ P, Q, I, moved }, n) => { for (let i = 0; i + 2 < I.length; i += 3) { const t = [I[i], I[i + 1], I[i + 2]], hit = t.some(v => moved[v]), f = face(P, ...t), g = face(Q, ...t), size = Math.max(Math.hypot(...f), Math.hypot(...g)); for (const v of t) { const o = ids[n][v]; o.size += size; o.moved ||= hit; for (let k = 0; k < 3; k++) { o.from[k] += f[k]; o.to[k] += g[k]; } } } });
  for (const g of groups.values()) { const flat = v => Math.hypot(...v) <= g.size * 1e-4; if (g.moved && !flat(g.to)) { if (flat(g.from)) g.set = M.norm(g.to); else g.turn = M.qmat(M.qbetween(g.from, g.to)); } } // 元の形で面がつぶれていれば、新しい面の向きを使う
  return ids;
}
// 1つのメッシュに weights（番号 → ウェイト）を加えた頂点。primitive ごとに変わった属性だけを返す
function deform(doc, mesh, weights) {
  const used = [...weights].filter(([, w]) => w), prims = mesh.primitives.map(p => {
    const { POSITION, NORMAL, TANGENT } = p.attributes, on = used.filter(([i]) => p.targets?.[i]?.POSITION !== undefined), P = readAccessor(doc, POSITION), Q = P.slice(), moved = new Uint8Array(P.length / 3);
    const add = (out, name, width) => { for (const [i, w] of on) { const acc = p.targets[i][name]; if (acc === undefined) continue; const D = readAccessor(doc, acc); for (let v = 0; v < D.length / 3; v++) for (let k = 0; k < 3; k++) { const d = D[v * 3 + k] * w; if (d) { out[v * width + k] += d; if (name === 'POSITION') moved[v] = 1; } } } };
    add(Q, 'POSITION', 3); const N = NORMAL === undefined ? null : readAccessor(doc, NORMAL), T = TANGENT === undefined ? null : readAccessor(doc, TANGENT);
    return { p, on, add, P, Q, N, T, moved, I: (p.mode ?? 4) !== 4 ? [] : p.indices === undefined ? Array.from({ length: P.length / 3 }, (_, i) => i) : readAccessor(doc, p.indices) }; });
  const given = prims.every(x => x.on.every(([i]) => x.p.targets[i].NORMAL !== undefined)), ids = given || prims.some(x => !x.N) ? null : turnNormals(prims); // 法線の差分を持つモーフは、それを使う
  return prims.map(x => { const { N, T, add, on } = x; if (!on.length && !ids) return null;
    if (given) { if (N) add(N, 'NORMAL', 3); if (T) add(T, 'TANGENT', 4); }
    else if (ids) ids[prims.indexOf(x)].forEach((g, v) => { for (const [A, w] of [[N, 3], [T, 4]]) { if (!A) continue; const o = [A[v * w], A[v * w + 1], A[v * w + 2]], n = g.turn ? M.dir(g.turn, o) : g.set && A === N ? g.set : null; if (n) n.forEach((c, k) => { A[v * w + k] = c; }); } });
    for (const [A, w] of [[N, 3], [T, 4]]) for (let i = 0; A && i < A.length; i += w) { const l = Math.hypot(A[i], A[i + 1], A[i + 2]); if (l > 1e-9) for (let k = 0; k < 3; k++) A[i + k] /= l; }
    return { POSITION: x.Q, ...(N && { NORMAL: N }), ...(T && { TANGENT: T }) }; });
}
const cache = new WeakMap(); // 組み立てのたびに計算し直さないよう、頂点の中身ごとに最後の結果を覚える
// json（state.doc.json の複製）と w に、固定した形を書き込む
export function applyBake({ doc, baked = [] }, json, w) {
  if (!baked.length) return; const sign = JSON.stringify(baked); if (cache.get(doc.bin)?.sign !== sign) cache.set(doc.bin, { sign, done: new Map() });
  const { done } = cache.get(doc.bin), made = new Map(), owner = new Map(), count = json.meshes.length;
  json.nodes.forEach((n, node) => {
    if (n.mesh === undefined || n.mesh >= count) return; const mi = n.mesh, weights = new Map(baked.filter(b => b.node === node).map(b => [b.index, b.weight])), key = `${mi}|${JSON.stringify([...weights].filter(x => x[1]))}`;
    if (made.has(key)) { n.mesh = made.get(key); return; }
    if (owner.has(mi)) n.mesh = json.meshes.push(structuredClone(doc.json.meshes[mi])) - 1; else owner.set(mi, key); made.set(key, n.mesh); // 同じメッシュを違う形で使うノードがあれば、メッシュを分ける
    if (![...weights.values()].some(Boolean)) return; if (!done.has(key)) done.set(key, deform(doc, doc.json.meshes[mi], weights));
    const shared = new Map(); json.meshes[n.mesh].primitives.forEach((p, i) => { const out = done.get(key)[i]; if (!out) return; const a = p.attributes, id = JSON.stringify([a.POSITION, a.NORMAL, a.TANGENT, [...weights.keys()].map(k => p.targets?.[k])]); // 頂点を共有する primitive では、データも共有する
      if (!shared.has(id)) shared.set(id, Object.fromEntries(Object.entries(out).map(([k, v]) => [k, w.accessor(v, k === 'TANGENT' ? 'VEC4' : 'VEC3', { target: 34962, minmax: k === 'POSITION' })]))); Object.assign(a, shared.get(id)); });
  });
  for (const o of [...json.meshes, ...json.nodes]) if (o.weights) o.weights = o.weights.map(() => 0);
}
// 固定した形を含む glTF。体の太さの見積もりなど、頂点を見る処理に使う
export function bakedDoc(state) { if (!state.baked.length) return state.doc; const json = structuredClone(state.doc.json), w = new BinWriter(json, state.doc.bin); applyBake(state, json, w); return w.finish(); }
