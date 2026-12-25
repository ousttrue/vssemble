// 揺れものが体にめり込まないための当たり判定（VRMC_springBone の colliders）。大きさはメッシュの頂点から見積もる
import { readAccessor } from './glb.js';
import { worldMatrices } from './pose.js';
import { activeChains } from './springs.js';
import * as M from './math.js';

const both = f => ['left', 'right'].flatMap(f);
// [部位, 表示名, 身長に対する標準の半径, [ボーン, 終点の候補]]。終点のない頭は球、ほかはカプセルにする
const PARTS = [
  ['head', '頭', 0.075, [['head', null]]],
  ['torso', '胴', 0.065, [['spine', ['chest', 'upperChest', 'neck', 'head']], ['chest', ['upperChest', 'neck', 'head']], ['upperChest', ['neck', 'head']], ['neck', ['head']]]],
  ['arms', '腕', 0.025, both(s => [[s + 'UpperArm', [s + 'LowerArm']], [s + 'LowerArm', [s + 'Hand']]])],
  ['legs', '脚', 0.045, both(s => [[s + 'UpperLeg', [s + 'LowerLeg']], [s + 'LowerLeg', [s + 'Foot']]])],
];
const MIN_POINTS = 8, at = (a, q) => a[Math.min(a.length - 1, Math.floor(a.length * q))], sorted = a => a.sort((x, y) => x - y);

// ノード → そのノードの影響が半分以上の頂点（ノードのローカル座標）。髪や服など、揺れものが多いメッシュは体の太さに使わない
function bodyPoints(doc, nodes, loose) {
  const { json } = doc, body = new Map(), all = new Map(), add = (m, n, p) => { if (!m.has(n)) m.set(n, []); m.get(n).push(p); };
  for (const n of json.nodes) {
    if (n.mesh === undefined || n.skin === undefined) continue; const skin = json.skins[n.skin], ibm = skin.inverseBindMatrices === undefined ? null : readAccessor(doc, skin.inverseBindMatrices);
    for (const { attributes: a } of json.meshes[n.mesh].primitives) {
      if (a.JOINTS_0 === undefined || a.WEIGHTS_0 === undefined) continue; const P = readAccessor(doc, a.POSITION), J = readAccessor(doc, a.JOINTS_0), W = readAccessor(doc, a.WEIGHTS_0), hit = []; let count = 0, soft = 0;
      for (let i = 0; i < W.length; i++) if (W[i] >= 0.5) { const j = J[i], node = skin.joints[j], v = (i >> 2) * 3; count++; if (loose.has(node)) soft++; else if (nodes.has(node)) hit.push([node, ibm ? M.point(ibm.subarray(j * 16, j * 16 + 16), [P[v], P[v + 1], P[v + 2]]) : [P[v], P[v + 1], P[v + 2]]]); }
      for (const [node, p] of hit) { add(all, node, p); if (soft <= count * 0.2) add(body, node, p); }
    }
  }
  return node => { const b = body.get(node) ?? []; return b.length >= MIN_POINTS ? b : all.get(node) ?? []; };
}

// 点とコライダーの軸との距離と方向
export function away(p, a, b) {
  let d = M.sub(p, a); if (b) { const ab = M.sub(b, a), t = Math.max(0, Math.min(1, M.dot(ab, d) / (M.dot(ab, ab) || 1))); d = d.map((v, k) => v - ab[k] * t); }
  return { d, distance: Math.hypot(...d) };
}

// 部位ごとの設定。size は太さの倍率。old を渡すと、オン・オフと倍率を引き継ぐ
export function autoColliders(doc, map, springs, old = []) {
  if (old.some(p => p.imported)) return old; // 読み込んだ VRM の設定は、人型の割り当てによらない
  const { json } = doc, world = worldMatrices(json), has = b => world[map[b]] !== undefined, pos = b => M.position(world[map[b]]);
  if (!has('head')) return [];
  const feet = ['leftFoot', 'rightFoot'].filter(has).map(b => pos(b)[1]), height = feet.length ? Math.abs(pos('head')[1] - Math.min(...feet)) || 1 : 1.4;
  const points = bodyPoints(doc, new Set(Object.values(map)), new Set(springs.flatMap(g => g.chains.flatMap(c => c.nodes))));
  return PARTS.flatMap(([part, label, ratio, bones]) => {
    const std = ratio * height, fit = r => Math.max(std * 0.4, Math.min(std * 3, r)), shapes = [];
    // 初期姿勢の揺れものを押しのけないよう、触れない太さまで細くする（ただし見積もりの 6 割まで）
    const users = springs.filter(g => g.hits.includes(part)).flatMap(g => g.chains.flatMap(c => c.nodes.slice(1).filter(i => world[i]).map(i => [M.position(world[i]), g.hitRadius])));
    const slim = (r, a, b) => Math.max(r * 0.6, Math.min(r, ...users.map(([p, hit]) => away(p, a, b).distance - hit)));
    for (const [bone, ends] of bones) {
      if (!has(bone)) continue; const m = world[map[bone]], inv = M.invert(m), scale = Math.hypot(m[0], m[1], m[2]), pts = points(map[bone]);
      if (!ends) {
        let offset = M.dir(inv, [0, std, 0]), r = std;
        if (pts.length >= MIN_POINTS) { const axes = [0, 1, 2].map(k => { const v = sorted(pts.map(p => p[k])); return [at(v, 0.05), at(v, 0.95)]; }); offset = axes.map(([a, b]) => (a + b) / 2); r = fit(axes.reduce((s, [a, b]) => s + (b - a) / 6, 0) * scale); }
        shapes.push({ bone, offset, radius: slim(r, M.point(m, offset)) }); continue;
      }
      const end = ends.find(has); if (!end) continue; const tail = M.point(inv, pos(end)), len = M.dot(tail, tail); if (len < 1e-12) continue;
      const dist = sorted(pts.filter(p => { const t = M.dot(p, tail) / len; return t > 0.1 && t < 0.9; }).map(p => away(p, [0, 0, 0], tail).distance * scale));
      shapes.push({ bone, offset: [0, 0, 0], tail, radius: slim(dist.length >= MIN_POINTS ? fit(at(dist, 0.5)) : std, pos(bone), pos(end)) });
    }
    const keep = old.find(p => p.part === part); return shapes.length ? [{ part, label, on: keep?.on ?? true, size: keep?.size ?? 1, shapes }] : [];
  });
}

// 使われている部位だけを出力する。groupsOf は、揺れものの設定 → colliderGroups の番号
export function buildColliders(springs, colliders, map) {
  const used = new Set(activeChains(springs).flatMap(c => c.group.collide ? c.hits ?? c.group.hits : [])), out = { colliders: [], colliderGroups: [] }, index = new Map(), shared = new Map();
  const push = c => out.colliders.push(c) - 1;
  for (const { part, label, on, size, shapes, imported, name = imported ? undefined : label } of colliders) {
    if (!on || !used.has(part)) continue;
    const ids = shapes.filter(s => (s.node ?? map[s.bone]) !== undefined).map(({ id, node, bone, offset, tail, radius, extensions }) => {
      const key = `${id}:${size}`; if (id !== undefined && shared.has(key)) return shared.get(key); // 複数のグループで共有されているもの
      const i = push({ node: node ?? map[bone], shape: tail ? { capsule: { offset, radius: radius * size, tail } } : { sphere: { offset, radius: radius * size } }, ...(extensions && { extensions: structuredClone(extensions) }) }); shared.set(key, i); return i;
    });
    if (ids.length) index.set(part, out.colliderGroups.push({ ...(name !== undefined && { name }), colliders: ids }) - 1);
  }
  return { ...out, groupsOf: (g, chain) => g.collide ? (chain.hits ?? g.hits).filter(p => index.has(p)).map(p => index.get(p)) : [] };
}
