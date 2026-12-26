// 読み込んだモデルのマテリアルの一覧。「モデル詳細」用で、画面で編集した値は含まない
import { imageMime } from './vrm.js';
import { LOOK, readLook } from './mtoon.js';

const MTOON = 'VRMC_materials_mtoon', UNLIT = 'KHR_materials_unlit';
const TEXTURES = [
  ['基本色', m => m.pbrMetallicRoughness?.baseColorTexture], ['影の色', m => m.extensions?.[MTOON]?.shadeMultiplyTexture], ['影の位置', m => m.extensions?.[MTOON]?.shadingShiftTexture], ['法線', m => m.normalTexture], ['発光', m => m.emissiveTexture],
  ['金属・粗さ', m => m.pbrMetallicRoughness?.metallicRoughnessTexture], ['遮蔽', m => m.occlusionTexture], ['MatCap', m => m.extensions?.[MTOON]?.matcapTexture], ['リムライト', m => m.extensions?.[MTOON]?.rimMultiplyTexture], ['輪郭線の太さ', m => m.extensions?.[MTOON]?.outlineWidthMultiplyTexture], ['UVアニメーション', m => m.extensions?.[MTOON]?.uvAnimationMaskTexture],
];
// FBX の画像は glTF に入れず、名前で外部ファイルと結び付ける。編集で差し替わる state.materials とは別に、元の名前と中身を持つ
export const sourceImages = textures => textures.map(t => [['基本色', t], ['法線', t?.normal], ['発光', t?.glow]].filter(([, x]) => x?.file || x?.bytes).map(([label, x]) => ({ label, file: x.file ?? '', bytes: imageMime(x.bytes) ? x.bytes : null, unsupported: !!x.bytes && !imageMime(x.bytes) })));

function glbImage({ json, bin }, label, ref) {
  const image = json.images?.[json.textures?.[ref.index]?.source]; if (!image) return { label, file: '', bytes: null, unsupported: true }; // WebP など、拡張だけで指定された画像
  const v = json.bufferViews?.[image.bufferView], bytes = v ? bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength) : null;
  return { label, file: image.name ?? '', bytes, uri: image.uri, unsupported: !bytes && !image.uri };
}
export function listMaterials({ doc, sources }) {
  const { json } = doc, list = (json.materials ?? []).map((m, i) => {
    const mt = m.extensions?.[MTOON], pbr = m.pbrMetallicRoughness ?? {}, base = pbr.baseColorFactor ?? [1, 1, 1, 1], look = readLook(m), kind = sources ? 'fbx' : mt ? 'mtoon' : m.extensions?.[UNLIT] ? 'unlit' : 'pbr';
    const textures = sources ? sources[i] ?? [] : TEXTURES.map(([label, get]) => [label, get(m)]).filter(([, t]) => t?.index !== undefined).map(([label, t]) => glbImage(doc, label, t));
    return { name: m.name ?? `material_${i}`, kind, meshes: [], triangles: 0, textures, color: base.slice(0, 3), alpha: base[3] ?? 1, look,
      shade: mt ? (LOOK.rimColor(mt.shadeColorFactor) ? mt.shadeColorFactor : [1, 1, 1]) : undefined, metallic: pbr.metallicFactor ?? 1, roughness: pbr.roughnessFactor ?? 1, alphaMode: m.alphaMode ?? 'OPAQUE', cutoff: m.alphaCutoff ?? 0.5, doubleSided: m.doubleSided === true };
  });
  json.meshes.forEach((mesh, k) => { const name = json.nodes.find(n => n.mesh === k)?.name ?? mesh.name ?? `mesh_${k}`;
    for (const p of mesh.primitives) { const it = list[p.material]; if (!it) continue; if (!it.meshes.includes(name)) it.meshes.push(name); if ((p.mode ?? 4) === 4) it.triangles += json.accessors[p.indices ?? p.attributes.POSITION].count / 3; } });
  return list;
}
