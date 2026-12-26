// 読み込んだモデルのノード（glTF の木）の一覧。「モデル詳細」用
import { readAccessor } from './glb.js';
import { boneDef, parentMap } from './humanoid.js';
import { worldMatrices } from './pose.js';
import * as M from './math.js';

// ジョイントのノード → { count: ウェイトのある頂点の数, meshes }。複数の primitive が同じ頂点を使っていれば、1回だけ数える
function influences(doc) {
  const { json } = doc, out = new Map();
  json.nodes.forEach((n, ni) => {
    if (n.mesh === undefined || n.skin === undefined) return; const joints = json.skins[n.skin].joints, seen = new Set(), name = n.name ?? json.meshes[n.mesh].name ?? `node_${ni}`;
    for (const { attributes: a } of json.meshes[n.mesh].primitives) {
      const sets = []; for (let s = 0; a[`JOINTS_${s}`] !== undefined && a[`WEIGHTS_${s}`] !== undefined; s++) sets.push([a[`JOINTS_${s}`], a[`WEIGHTS_${s}`]]);
      const key = String(sets); if (!sets.length || seen.has(key)) continue; seen.add(key);
      const count = new Uint32Array(joints.length), last = new Int32Array(joints.length).fill(-1), data = sets.map(p => p.map(i => readAccessor(doc, i)));
      for (let v = 0, c = data[0][1].length / 4; v < c; v++) for (const [J, W] of data) for (let k = v * 4; k < v * 4 + 4; k++) if (W[k] > 0 && last[J[k]] !== v) { last[J[k]] = v; count[J[k]]++; }
      joints.forEach((node, i) => { if (!count[i]) return; if (!out.has(node)) out.set(node, { count: 0, meshes: [] }); const o = out.get(node); o.count += count[i]; if (!o.meshes.includes(name)) o.meshes.push(name); });
    }
  });
  return out;
}
// 親 → 子の順に並べる。depth は字下げの段数、bone は割り当て済みのボーン名、joint はスキンのジョイントかどうか
export function listNodes(doc, map) {
  const { json } = doc, parent = parentMap(json), world = worldMatrices(json), weights = influences(doc), joints = new Set((json.skins ?? []).flatMap(s => s.joints)), bones = new Map(Object.entries(map).map(([k, i]) => [i, boneDef.get(k)?.label ?? k])), out = [], name = i => json.nodes[i].name ?? `node_${i}`;
  const walk = (i, depth) => { const n = json.nodes[i];
    out.push({ node: i, name: name(i), depth, parent: parent[i] < 0 ? '' : name(parent[i]), bone: bones.get(i) ?? '', mesh: n.mesh !== undefined, joint: joints.has(i), vertices: weights.get(i)?.count ?? 0, meshes: weights.get(i)?.meshes ?? [], position: M.position(world[i]) });
    n.children?.forEach(c => walk(c, depth + 1)); };
  json.nodes.forEach((_, i) => { if (parent[i] < 0 && world[i]) walk(i, 0); }); return out;
}
