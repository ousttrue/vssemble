// ファイル群 → 編集状態。ここで外部ファイル（テクスチャ）も名前で結び付ける
import { msg } from './i18n.js';
import { parseFbx } from './fbx.js';
import { fbxToGltf } from './fbx-to-gltf.js';
import { parseGlb } from './glb.js';
import { autoMap } from './humanoid.js';
import { autoExpressions } from './expressions.js';
import { autoSprings } from './springs.js';
import { autoColliders } from './colliders.js';
import { importVrm, isVrm1 } from './vrm-import.js';
import { readLook, slots } from './mtoon.js';
import { sourceImages } from './materials.js';
import { toImage } from './tga.js';
import { isVrm0, migrateVrm0 } from './vrm0.js';
import { defaultMeta, defaultLookAt, imageMime } from './vrm.js';

export async function openModel(name, buffer) {
  let doc, textures = [], warnings = [], info;
  if (/\.fbx$/i.test(name)) ({ doc, textures, warnings, info } = fbxToGltf(await parseFbx(buffer)));
  else {
    doc = parseGlb(buffer); info = { format: 'GLB' }; const j = doc.json;
    const bad = (j.extensionsRequired ?? []).filter(e => /draco|meshopt|quantization|basisu/i.test(e)); if (bad.length) throw new Error(msg`圧縮されたGLBには未対応です（${bad.join(', ')}）`);
    if (j.buffers?.some(b => b.uri) || j.images?.some(i => i.uri && !i.uri.startsWith('data:'))) throw new Error(msg('外部ファイルを参照するGLBには未対応です。1ファイルにまとめて書き出してください'));
    if (!j.nodes?.length || !j.meshes?.length) throw new Error(msg('GLBにメッシュが見つかりません'));
    if (isVrm0(j)) { migrateVrm0(doc, warnings); info.vrm0 = true; }
    if (j.extensions?.VRMC_vrm && !isVrm1(j)) warnings.push(msg('対応していない版のVRM設定は引き継がれません。このアプリの設定で上書きします'));
    if (j.animations?.length) warnings.push(msg('アニメーションは書き出しに含まれません'));
  }
  for (const t of textures.flatMap(t => [t, t?.normal, t?.glow])) if (t?.bytes) t.bytes = await toImage(t.bytes) ?? t.bytes; // 埋め込みの TGA は PNG に変える
  const map = autoMap(doc.json), springs = autoSprings(doc, map), meta = defaultMeta(); meta.name = name.replace(/\.[^.]+$/, '');
  const fbx = /\.fbx$/i.test(name);
  const image = t => ({ file: t?.file ?? '', bytes: imageMime(t?.bytes) ? t.bytes : null }); // 埋め込みでも、PSD などは使えない
  const materials = (doc.json.materials ?? []).map((m, i) => ({ ...image(textures[i]), maps: { normal: { ...image(textures[i]?.normal), scale: textures[i]?.normal?.scale ?? 1 }, glow: image(textures[i]?.glow) }, shading: fbx || m.extensions?.VRMC_materials_mtoon ? 'mtoon' : m.extensions?.KHR_materials_unlit ? 'unlit' : 'mtoon', alphaMode: m.alphaMode ?? 'OPAQUE', doubleSided: m.doubleSided ?? false, shade: 0.8, look: readLook(m) }));
  const state = { name, doc, map, meta, materials, sources: fbx ? sourceImages(textures) : null, lookAt: defaultLookAt(map), expressions: autoExpressions(doc), springs, colliders: autoColliders(doc, map, springs), firstPerson: new Map(), splits: [], baked: [], thumbnail: { file: '', bytes: null }, warnings, info };
  if (isVrm1(doc.json)) importVrm(state);
  return state;
}
export function attachTexture(state, name, bytes) {
  const base = s => s.toLowerCase().normalize('NFC'); let n = 0;
  for (const m of [...state.materials.flatMap(slots), state.thumbnail]) if (m.file && base(m.file) === base(name)) { m.bytes = bytes; n++; }
  return n;
}
