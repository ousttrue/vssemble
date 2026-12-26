// 解析済みFBX → glTF 2.0（メートル・Y-up・右手系）。スケールは頂点とノード位置へ焼き込む。
import { msg } from './i18n.js';
import { child, value, cleanName, properties } from './fbx.js';
import { BinWriter } from './glb.js';
import * as M from './math.js';

const ORDER = ['XYZ', 'XZY', 'YZX', 'YXZ', 'ZXY', 'ZYX'];
function euler(v = [0, 0, 0], order = 0) {
  const ax = { X: a => M.qmat([Math.sin(a/2),0,0,Math.cos(a/2)]), Y: a => M.qmat([0,Math.sin(a/2),0,Math.cos(a/2)]), Z: a => M.qmat([0,0,Math.sin(a/2),Math.cos(a/2)]) };
  const val = { X: v[0], Y: v[1], Z: v[2] };
  return [...(ORDER[order] ?? 'XYZ')].reduce((m, k) => M.mul(ax[k](val[k] * Math.PI / 180), m), M.ident());
}
function localMatrix(p) {
  const T = k => M.translation(p[k] ?? [0,0,0]), I = k => M.translation((p[k] ?? [0,0,0]).map(v => -v));
  return M.mulAll(T('Lcl Translation'), T('RotationOffset'), T('RotationPivot'), euler(p.PreRotation), euler(p['Lcl Rotation'], p.RotationOrder),
    M.invert(euler(p.PostRotation)), I('RotationPivot'), T('ScalingOffset'), T('ScalingPivot'), M.scaling(p['Lcl Scaling'] ?? [1,1,1]), I('ScalingPivot'));
}
const geometric = p => M.mulAll(M.translation(p.GeometricTranslation ?? [0,0,0]), euler(p.GeometricRotation), M.scaling(p.GeometricScaling ?? [1,1,1]));

function layerReader(geo, layer, dataName, indexName, width) {
  const l = child(geo, layer); if (!l) return null;
  const data = value(l, dataName), idx = value(l, indexName), map = value(l, 'MappingInformationType'), ref = value(l, 'ReferenceInformationType');
  if (!data) return null;
  return (corner, cp, poly) => {
    let i = map === 'ByPolygonVertex' ? corner : map === 'ByPolygon' ? poly : map === 'AllSame' ? 0 : cp;
    if (ref !== 'Direct' && idx) i = idx[i];
    const out = []; for (let k = 0; k < width; k++) out.push(data[i * width + k] ?? 0); return out;
  };
}
// 耳切り法。凹んだ四角形・多角形でも裏返らない
export function triangulate(pts) {
  const n = pts.length; if (n < 3) return []; if (n === 3) return [[0, 1, 2]];
  let nm = [0, 0, 0]; for (let i = 0; i < n; i++) { const c = M.cross(M.sub(pts[i], pts[0]), M.sub(pts[(i + 1) % n], pts[0])); nm = nm.map((v, k) => v + c[k]); }
  const rest = [...pts.keys()], out = [], area = (a, b, c) => M.dot(M.cross(M.sub(pts[b], pts[a]), M.sub(pts[c], pts[a])), nm);
  while (rest.length > 3) {
    let best = -1, score = Infinity;
    for (let i = 0; i < rest.length; i++) {
      const a = rest.at(i - 1), b = rest[i], c = rest[(i + 1) % rest.length];
      if (area(a, b, c) <= 0) continue;
      if (rest.some(p => p !== a && p !== b && p !== c && area(a, b, p) >= 0 && area(b, c, p) >= 0 && area(c, a, p) >= 0)) continue;
      const d = Math.hypot(...M.sub(pts[a], pts[c])); if (d < score - 1e-9) { score = d; best = i; }
    }
    if (best < 0) best = 1; // 面積ゼロなどの縮退
    out.push([rest.at(best - 1), rest[best], rest[(best + 1) % rest.length]]); rest.splice(best, 1);
  }
  out.push([...rest]); return out;
}
const baseName = p => String(p ?? '').split(/[\\/]/).pop();

export function fbxToGltf({ roots, version }) {
  const top = n => roots.find(r => r.name === n), warnings = [];
  const gs = properties(top('GlobalSettings') ?? { children: [] });
  const objects = new Map(), kids = new Map(), parents = new Map();
  for (const o of top('Objects')?.children ?? []) objects.set(String(o.props[0]), o);
  for (const c of top('Connections')?.children ?? []) {
    const s = String(c.props[1]), d = String(c.props[2]), rel = c.props[3];
    if (!kids.has(d)) kids.set(d, []); kids.get(d).push({ id: s, rel });
    if (!parents.has(s)) parents.set(s, []); parents.get(s).push({ id: d, rel });
  }
  const childrenOf = (id, type, sub) => (kids.get(id) ?? []).filter(k => { const o = objects.get(k.id); return o?.name === type && (!sub || o.props[2] === sub); });
  // 座標系と単位
  const axis = M.ident().map(() => 0); axis[15] = 1;
  const put = (row, src, sign) => { axis[src * 4 + row] = sign; };
  put(0, gs.CoordAxis ?? 0, gs.CoordAxisSign ?? 1); put(1, gs.UpAxis ?? 1, gs.UpAxisSign ?? 1); put(2, gs.FrontAxis ?? 2, gs.FrontAxisSign ?? 1);
  const unit = (gs.UnitScaleFactor ?? 1) / 100, rootM = M.mul(axis, M.scaling([unit, unit, unit]));

  const json = { asset: { version: '2.0', generator: 'vssemble' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [] };
  const w = new BinWriter(json), nodeOf = new Map(), world = [], rigid = [], used = new Map();
  const unique = n => { const k = used.get(n) ?? 0; used.set(n, k + 1); return k ? `${n}_${k}` : n; };
  (function walk(id, pm, pr, parentIndex) {
    for (const { id: cid } of childrenOf(id, 'Model')) {
      if (nodeOf.has(cid)) continue;
      const o = objects.get(cid), p = properties(o); if (['Camera', 'Light'].includes(o.props[2])) continue;
      const m = M.mul(pm, localMatrix(p)), r = M.mul(M.translation(M.position(m)), M.qmat(M.matQuat(m))), l = M.mul(M.invert(pr), r);
      const i = json.nodes.push({ name: unique(cleanName(o.props[1]) || 'node'), translation: M.position(l), rotation: M.matQuat(l) }) - 1;
      nodeOf.set(cid, i); world[i] = m; rigid[i] = r;
      (parentIndex < 0 ? json.scenes[0].nodes : (json.nodes[parentIndex].children ??= [])).push(i);
      walk(cid, m, r, i);
    }
  })('0', rootM, M.ident(), -1);

  // マテリアル
  const matOf = new Map(), textures = [];
  const material = id => {
    if (matOf.has(id)) return matOf.get(id);
    const o = id && objects.get(id), p = o ? properties(o) : {};
    const linked = re => id && (kids.get(id) ?? []).find(k => re.test(k.rel ?? '') && objects.get(k.id)?.name === 'Texture');
    const image = link => { // 結び付いた画像のファイル名と、FBX に埋め込まれた中身
      if (!link) return { file: '', bytes: null }; const video = childrenOf(link.id, 'Video')[0], v = video && objects.get(video.id), content = v && value(v, 'Content'), t = objects.get(link.id);
      return { file: baseName(value(t, 'RelativeFilename') || value(t, 'FileName') || (v && value(v, 'RelativeFilename'))), bytes: content instanceof Uint8Array && content.length > 8 ? content.slice() : null };
    };
    const tex = linked(/Diffuse|BaseColor/i), glow = image(linked(/Emissive|emit_color|emission_map/i)), bump = image(linked(/^Bump$|bump_map/i)); let normal = image(linked(/Normal/i));
    if (!normal.file && !normal.bytes && bump.file) { // Bump には白黒の高さ画像も使われる。法線マップと分かる名前のときだけ使う
      if (/normal|nrm|nml|法線|[_-]n\.[^.]+$/i.test(bump.file)) normal = bump; else warnings.push(msg`バンプ画像「${bump.file}」は、法線マップか分からないため使いませんでした。「素材」タブで指定できます`);
    }
    const c = p.DiffuseColor ?? [1, 1, 1], lin = v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    const alpha = tex ? 1 : typeof p.Opacity === 'number' ? p.Opacity : 1;
    const power = typeof p.EmissiveFactor === 'number' ? Math.max(0, p.EmissiveFactor) : 1, light = (glow.file || glow.bytes ? [1, 1, 1] : p.EmissiveColor ?? [0, 0, 0]).map(v => Math.min(1, lin(Math.max(0, v)) * Math.min(1, power))), glows = light.some(v => v > 0);
    const i = json.materials.push({ name: (o && cleanName(o.props[1])) || 'material', pbrMetallicRoughness: { baseColorFactor: tex ? [1, 1, 1, 1] : [...c.map(lin), alpha], metallicFactor: 0, roughnessFactor: 0.9 }, doubleSided: true, ...(alpha < 1 && { alphaMode: 'BLEND' }), ...(glows && { emissiveFactor: light }), ...(glows && power > 1 && { extensions: { KHR_materials_emissive_strength: { emissiveStrength: power } } }) }) - 1;
    if (glows && power > 1) json.extensionsUsed = ['KHR_materials_emissive_strength'];
    textures[i] = { ...image(tex), normal: { ...normal, scale: p.BumpFactor > 0 ? p.BumpFactor : 1 }, glow }; matOf.set(id, i); return i;
  };

  for (const [gid, geo] of objects) {
    if (geo.name !== 'Geometry' || geo.props[2] !== 'Mesh') continue;
    const owner = (parents.get(gid) ?? []).find(p => nodeOf.has(p.id)); if (!owner) continue;
    const ni = nodeOf.get(owner.id), op = properties(objects.get(owner.id)), geoM = geometric(op);
    const cps = value(geo, 'Vertices'), pvi = value(geo, 'PolygonVertexIndex'); if (!cps?.length || !pvi?.length) continue;
    // スキン
    const skinId = childrenOf(gid, 'Deformer', 'Skin')[0]?.id;
    const clusters = skinId ? childrenOf(skinId, 'Deformer', 'Cluster').map(c => ({ o: objects.get(c.id), joint: childrenOf(c.id, 'Model')[0]?.id })).filter(c => nodeOf.has(c.joint) && value(c.o, 'Transform') && value(c.o, 'TransformLink')) : [];
    let B, skin, influence;
    if (clusters.length) {
      const c0 = clusters.find(c => value(c.o, 'Indexes')?.length) ?? clusters[0];
      // メッシュのバインド時ワールド行列。頂点はこの空間（Y-up・メートル）へ焼き込む
      B = M.mulAll(rootM, [...value(c0.o, 'TransformLink')], [...value(c0.o, 'Transform')], geoM);
      const Bi = M.invert(B), joints = [], ibm = []; influence = Array.from({ length: cps.length / 3 }, () => []);
      for (const c of clusters) {
        const n = nodeOf.get(c.joint); if (joints.includes(n)) continue;
        const j = joints.push(n) - 1; ibm.push(...M.mulAll(M.invert(rigid[n]), world[n], [...value(c.o, 'Transform')], geoM, Bi).map((v, k) => k % 4 === 3 ? (k === 15 ? 1 : 0) : v));
        const ix = value(c.o, 'Indexes') ?? [], wt = value(c.o, 'Weights') ?? [];
        ix.forEach((v, k) => { if (wt[k] > 0) influence[v]?.push([j, wt[k]]); });
      }
      const loose = influence.filter(x => !x.length).length; if (loose) warnings.push(msg`${cleanName(objects.get(owner.id).props[1])}: ウェイトのない頂点が${loose}個あり、先頭のジョイントに割り当てました`);
      json.skins ??= []; skin = json.skins.push({ joints, inverseBindMatrices: w.accessor(new Float32Array(ibm), 'MAT4') }) - 1;
    } else B = M.mulAll(M.invert(rigid[ni]), world[ni], geoM);
    const flip = M.det3(B) < 0, NM = M.invert(B), nrm = ([x, y, z]) => M.norm([NM[0]*x+NM[1]*y+NM[2]*z, NM[4]*x+NM[5]*y+NM[6]*z, NM[8]*x+NM[9]*y+NM[10]*z]);
    const pos = []; for (let i = 0; i < cps.length; i += 3) pos.push(M.point(B, [cps[i], cps[i+1], cps[i+2]]));
    const getN = layerReader(geo, 'LayerElementNormal', 'Normals', 'NormalsIndex', 3), getUV = layerReader(geo, 'LayerElementUV', 'UV', 'UVIndex', 2), getM = layerReader(geo, 'LayerElementMaterial', 'Materials', '-', 1);
    const polys = []; let cur = []; pvi.forEach((v, k) => { cur.push([v < 0 ? ~v : v, k]); if (v < 0) { polys.push(cur); cur = []; } });
    const tris = polys.map(p => triangulate(p.map(([cp]) => pos[cp])));
    let smooth; if (!getN) {
      smooth = pos.map(() => [0, 0, 0]);
      polys.forEach((p, i) => tris[i].forEach(t => { const [a, b, c] = t.map(k => p[k][0]), f = M.cross(M.sub(pos[b], pos[a]), M.sub(pos[c], pos[a])); for (const v of [a, b, c]) smooth[v] = smooth[v].map((x, k) => x + (flip ? -f[k] : f[k])); }));
    }
    const mats = childrenOf(owner.id, 'Material').map(k => k.id), prims = new Map();
    polys.forEach((p, pi) => {
      const slot = getM ? getM(p[0][1], p[0][0], pi)[0] : 0;
      if (!prims.has(slot)) prims.set(slot, { key: new Map(), P: [], N: [], U: [], J: [], W: [], I: [], cp: [] });
      const g = prims.get(slot);
      const ids = p.map(([cp, corner]) => {
        const n = getN ? nrm(getN(corner, cp, pi)) : M.norm(smooth[cp]), uv = getUV ? getUV(corner, cp, pi) : [0, 0];
        const key = `${cp}|${n.map(v => v.toFixed(4))}|${uv.map(v => v.toFixed(6))}`; let id = g.key.get(key);
        if (id === undefined) {
          id = g.cp.push(cp) - 1; g.key.set(key, id); g.P.push(...pos[cp]); g.N.push(...n); g.U.push(uv[0], 1 - uv[1]);
          if (influence) {
            const inf = influence[cp].length ? [...influence[cp]].sort((a, b) => b[1] - a[1]).slice(0, 4) : [[0, 1]], s = inf.reduce((a, b) => a + b[1], 0);
            for (let k = 0; k < 4; k++) { g.J.push(inf[k]?.[0] ?? 0); g.W.push(inf[k] ? inf[k][1] / s : 0); }
          }
        }
        return id;
      });
      for (const [a, b, c] of tris[pi]) g.I.push(...(flip ? [ids[a], ids[c], ids[b]] : [ids[a], ids[b], ids[c]]));
    });
    // モーフ
    const shapes = childrenOf(gid, 'Deformer', 'BlendShape').flatMap(b => childrenOf(b.id, 'Deformer', 'BlendShapeChannel')).map(c => {
      const o = objects.get(c.id), s = childrenOf(c.id, 'Geometry', 'Shape'); if (!s.length) return null;
      if (s.length > 1) warnings.push(msg`モーフ ${cleanName(o.props[1])}: 中間形状は使わず、最終形状だけを変換しました`);
      const g = objects.get(s.at(-1).id), ix = value(g, 'Indexes') ?? [], v = value(g, 'Vertices') ?? [], n = value(g, 'Normals');
      const hasN = n?.length === v.length && n.some(x => Math.abs(x) > 1e-6), d = new Map();
      ix.forEach((cp, k) => d.set(cp, [M.dir(B, [v[k*3], v[k*3+1], v[k*3+2]]), hasN ? M.dir(B, [n[k*3], n[k*3+1], n[k*3+2]]) : null]));
      return { name: cleanName(o.props[1]), weight: (value(o, 'DeformPercent') ?? 0) / 100, d };
    }).filter(Boolean);
    const primitives = [...prims].map(([slot, g]) => {
      const n = g.cp.length, A = { POSITION: w.accessor(new Float32Array(g.P), 'VEC3', { target: 34962, minmax: true }), NORMAL: w.accessor(new Float32Array(g.N), 'VEC3', { target: 34962 }) };
      if (getUV) A.TEXCOORD_0 = w.accessor(new Float32Array(g.U), 'VEC2', { target: 34962 });
      if (influence) { A.JOINTS_0 = w.accessor(new Uint16Array(g.J), 'VEC4', { target: 34962 }); A.WEIGHTS_0 = w.accessor(new Float32Array(g.W), 'VEC4', { target: 34962 }); }
      const prim = { attributes: A, indices: w.accessor(n > 65535 ? new Uint32Array(g.I) : new Uint16Array(g.I), 'SCALAR', { target: 34963 }), material: material(mats[slot] ?? mats[0] ?? '') };
      if (shapes.length) prim.targets = shapes.map(s => {
        const ix = [], v = []; g.cp.forEach((cp, i) => { const d = s.d.get(cp)?.[0]; if (d && Math.hypot(...d) > 1e-7) { ix.push(i); v.push(...d); } });
        return { POSITION: w.sparseVec3(n, ix, new Float32Array(v)) };
      });
      return prim;
    });
    const mesh = json.meshes.push({ name: json.nodes[ni].name, primitives, ...(shapes.length && { weights: shapes.map(s => s.weight), extras: { targetNames: shapes.map(s => s.name) } }) }) - 1;
    const leaf = !json.nodes[ni].children && json.scenes[0].nodes.includes(ni);
    if (skin === undefined) json.nodes[ni].mesh = mesh;
    else if (leaf) { json.nodes[ni] = { name: json.nodes[ni].name, mesh, skin }; } // スキンメッシュはノード変換の影響を受けないためルート直下・無変換にする
    else json.scenes[0].nodes.push(json.nodes.push({ name: unique(json.nodes[ni].name), mesh, skin }) - 1);
  }
  if (!json.meshes.length) throw new Error(msg('FBXにメッシュが見つかりません'));
  if (!json.materials.length) delete json.materials;
  return { doc: w.finish(), textures, warnings, info: { format: `FBX ${version / 1000}`, unit: unit * 100 } };
}
