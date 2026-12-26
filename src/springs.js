// 揺れもの（VRMC_springBone）の自動検出、検査、組み立て
import { msg, part } from './i18n.js';
import { readAccessor } from './glb.js';
import { parentMap } from './humanoid.js';
import { buildColliders } from './colliders.js';
import * as M from './math.js';

// [種類, 表示名, 名前の規則, 初期値, 当たる体の部位]。上から順に判定する（ponytail を「しっぽ」にしないため、髪を先に見る）
export const KINDS = [
  ['skirt', 'スカート', /skirt|スカート/i, { stiffness: 1, gravityPower: 0.1, dragForce: 0.5 }, ['legs']],
  ['hair', '髪', /hair|ahoge|bangs?|fringe|braid|pony|twin_?tail|髪|アホ毛|おさげ|もみあげ|ツインテ|ポニテ/i, { stiffness: 1, gravityPower: 0.05, dragForce: 0.4 }, ['head', 'torso', 'arms']],
  ['bust', '胸', /bust|breast|boob|乳|胸/i, { stiffness: 2, gravityPower: 0, dragForce: 0.5 }, []],
  ['ear', '耳', /(^|[^A-Za-z])ear|Ear|耳/, { stiffness: 2, gravityPower: 0, dragForce: 0.5 }, []],
  ['tail', 'しっぽ', /tail|しっぽ|尻尾/i, { stiffness: 1, gravityPower: 0.05, dragForce: 0.4 }, ['legs']],
  ['cloth', '布・飾り', /ribbon|cloth|coat|cape|cloak|sleeve|scarf|string|strap|necktie|(^|[^a-z])tie|リボン|袖|マント|紐|ひも|ネクタイ|マフラー/i, { stiffness: 1, gravityPower: 0.1, dragForce: 0.4 }, ['torso', 'legs']],
  ['other', 'その他', /(?:)/, { stiffness: 1, gravityPower: 0, dragForce: 0.4 }, ['torso', 'legs']],
];
export const kindOf = names => KINDS.find(k => names.some(n => k[2].test(n)));
// 設定値を変える。読み込んだ VRM の joint ごとの値も、同じ値にそろえる
export const springLabel = g => part(g.kind === 'bust' ? '胸|bust' : g.label); // 画面に出す名前。ボーンの「胸」とは英語が違う
export function setParam(g, k, v) { g[k] = v; for (const c of g.chains ?? []) c.joints?.slice(0, -1).forEach(j => { j[k] = v; }); }
const HELPER = /twist|roll|(^|[^a-z])ik([^a-z]|$)|捩|metacarpal/i; // 補助ノードは候補にしない
const TAIL_LENGTH = 0.07; // 末端のノードも揺らすために足す空ノードまでの距離（VRM 0.x の挙動に合わせた 7cm）

function weightedNodes(doc) {
  const { json } = doc, out = new Set();
  for (const n of json.nodes) {
    if (n.mesh === undefined || n.skin === undefined) continue; const joints = json.skins[n.skin].joints;
    for (const { attributes: a } of json.meshes[n.mesh].primitives) for (let s = 0; a[`JOINTS_${s}`] !== undefined && a[`WEIGHTS_${s}`] !== undefined; s++) {
      const J = readAccessor(doc, a[`JOINTS_${s}`]), W = readAccessor(doc, a[`WEIGHTS_${s}`]);
      for (let i = 0; i < W.length; i++) if (W[i] > 0) out.add(joints[J[i]]);
    }
  }
  return out;
}

// 種類ごとの設定。chains.nodes は枝分かれのないノードの列（根元 → 先）、end は最後のノードが終点かどうか
export function autoSprings(doc, map) {
  const { json } = doc, human = new Set(Object.values(map)), weighted = weightedNodes(doc), parent = parentMap(json);
  if (map.hips === undefined) return [];
  const kids = i => (json.nodes[i].children ?? []).filter(c => json.nodes[c].mesh === undefined);
  const memo = new Map(), info = i => { // 子孫にボーンやウェイトがあるか、先までの深さ
    if (!memo.has(i)) { const k = kids(i).map(info); memo.set(i, { human: human.has(i) || k.some(x => x.human), weight: weighted.has(i) || k.some(x => x.weight), depth: 1 + Math.max(0, ...k.map(x => x.depth)) }); }
    return memo.get(i);
  };
  const chains = [], name = i => json.nodes[i].name ?? `node_${i}`;
  function follow(i, path) {
    const nodes = []; let end = false;
    for (;;) {
      nodes.push(i); const live = kids(i).filter(c => info(c).weight && !HELPER.test(name(c))).sort((a, b) => info(b).depth - info(a).depth);
      live.slice(1).forEach(c => start(c, [...path, ...nodes])); // 枝は別の列にする
      if (live.length) { i = live[0]; continue; }
      const tip = kids(i)[0]; if (tip !== undefined) { nodes.push(tip); end = true; } // ウェイトのない先端は、揺らさず終点として使う
      break;
    }
    const names = [...path, ...nodes].map(name), kind = kindOf(names)[0];
    chains.push({ kind, nodes, end, on: true });
  }
  function start(i, path) {
    if (!info(i).weight || HELPER.test(name(i))) return;
    const live = kids(i).filter(c => info(c).weight);
    // 根元で枝分かれするノードは束ね役とみなし、揺らさない
    if (live.length > 1) live.forEach(c => start(c, [...path, i])); else follow(i, path);
  }
  let root = map.hips; while (parent[root] >= 0) root = parent[root];
  (function walk(i) { for (const c of kids(i)) info(c).human ? walk(c) : start(c, []); })(root);
  return KINDS.flatMap(([kind, label, , params, hits]) => {
    const list = chains.filter(c => c.kind === kind).map(({ nodes, end, on }) => ({ nodes, end, on }));
    return list.length ? [{ kind, label, on: kind !== 'other', ...params, hitRadius: 0.02, hits, collide: hits.length > 0, chains: list }] : [];
  });
}

export const activeChains = springs => springs.flatMap(g => g.on ? g.chains.filter(c => c.on).map(c => ({ group: g, ...c })) : []);

// エラー文は「揺れもの」で始める（main.js の status がタブの印に使う）
export function checkSprings(json, map, springs) {
  const human = new Set(Object.values(map)), errors = [];
  for (const g of springs) {
    const bad = activeChains([g]).flatMap(c => c.nodes).find(i => human.has(i));
    if (bad !== undefined) errors.push(msg`揺れもの「${springLabel(g)}」に、ボーンに割り当てたノード（${json.nodes[bad].name ?? bad}）が含まれています。「揺れ」タブで外すか、自動でやり直してください`);
  }
  return errors;
}

// json.nodes に終点の空ノードを足すことがある。既存ノードの番号は変えない
export function buildSprings(json, springs, world, colliders, map) {
  const { groupsOf, ...hit } = buildColliders(springs, colliders, map);
  const parent = parentMap(json), out = [], at = i => M.position(world[i]), far = (a, b) => Math.hypot(...M.sub(at(a), at(b))) > 1e-5;
  for (const c of activeChains(springs)) {
    const { group: g, nodes, end } = c, groups = groupsOf(g, c), hits = groups.length && { colliderGroups: groups }; if (!nodes.every(i => world[i])) continue; // シーンに含まれないノード
    if (c.joints) { out.push({ ...(c.name !== undefined && { name: c.name }), joints: structuredClone(c.joints), ...hits, ...(c.center !== undefined && { center: c.center }) }); continue; } // 読み込んだ VRM の設定
    // 長さ 0 の区間は回転を計算できないので、重なったノードを飛ばす
    const list = []; for (const n of nodes) if (!list.length || far(n, list.at(-1))) list.push(n);
    const last = list.at(-1);
    if (!end || last !== nodes.at(-1)) {
      const p = parent[last], d = p >= 0 && far(last, p) ? M.norm(M.sub(at(last), at(p))) : [0, -1, 0];
      const i = json.nodes.push({ name: `${json.nodes[last].name ?? 'node'}_end`, translation: M.dir(M.invert(world[last]), d.map(v => v * TAIL_LENGTH)) }) - 1;
      (json.nodes[last].children ??= []).push(i); list.push(i);
    }
    const { stiffness, gravityPower, dragForce, hitRadius } = g;
    out.push({ name: json.nodes[nodes[0]].name ?? g.label, joints: list.map((node, i) => i === list.length - 1 ? { node } : { node, hitRadius, stiffness, gravityPower, gravityDir: [0, -1, 0], dragForce }), ...hits });
  }
  return out.length ? { specVersion: '1.0', ...(hit.colliders.length && hit), springs: out } : null;
}
