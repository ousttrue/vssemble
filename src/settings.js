// 編集内容 ↔ 差分ファイル（モデル名.vssemble.json、なければ共通の vssemble.json）。モデルを作り直しても使えるよう、番号ではなく名前で記録する
import { msg, part } from './i18n.js';
import { BONES, autoMap } from './humanoid.js';
import { PRESETS, listMorphs, newExpression } from './expressions.js';
import { COLOR_TYPES } from './material-binds.js';
import { autoSprings } from './springs.js';
import { autoColliders } from './colliders.js';
import { LOOK, slots } from './mtoon.js';
import { toTPose } from './pose.js';
import { splitMorph } from './split.js';
import { bakedDoc } from './bake.js';
import { ENUMS, isVrm1 } from './vrm-import.js';
import { defaultLookAt, defaultMeta, imageMime } from './vrm.js';

export const SETTINGS_EXT = '.vssemble.json', SHARED = 'vssemble.json';
export const CAPTURED = 'プレビューから撮影';
const VERSION = 1, OVERRIDES = ['overrideBlink', 'overrideLookAt', 'overrideMouth'], SPRING = { stiffness: 100, gravityPower: 100, dragForce: 1, hitRadius: 10 };
const key = s => s.toLowerCase().normalize('NFC');
export const settingsName = model => model.replace(/\.[^.]+$/, '') + SETTINGS_EXT;
export const isSettings = name => key(name).endsWith(SETTINGS_EXT) || key(name) === SHARED;
// モデルに使う差分ファイルを選び、paths の番号を返す（なければ -1）。パスは「フォルダ/ファイル名」
export function pickSettings(paths, model) {
  const split = p => { const i = p.lastIndexOf('/'); return [key(p.slice(0, i + 1)), key(p.slice(i + 1))]; }, [dir, file] = split(model), all = paths.map(split), own = key(settingsName(file));
  // 近いフォルダを優先する。共通ファイルは、別のモデルの作者名や利用条件を取り違えないよう、同じフォルダか上のフォルダのものだけを使う
  const nearest = name => all.reduce((best, [d, n], i) => n === name && dir.startsWith(d) && (best < 0 || d.length > all[best][0].length) ? i : best, -1);
  const exact = nearest(own); if (exact >= 0) return exact;
  const elsewhere = all.findIndex(([, n]) => n === own); return elsewhere >= 0 ? elsewhere : nearest(SHARED);
}

// 同じ名前が複数あるときは「名前#2」のように、現れた順で区別する
function namer(names) {
  const seen = new Map(), keys = names.map(n => { const k = seen.get(n) ?? 0; seen.set(n, k + 1); return k ? `${n}#${k + 1}` : n; });
  return { key: i => keys[i], index: k => { const i = keys.indexOf(k); return i < 0 ? undefined : i; } };
}
const nodeNames = json => namer(json.nodes.map((n, i) => n.name ?? `node_${i}`)), materialNames = json => namer(json.materials?.map((m, i) => m.name ?? `material_${i}`) ?? []);
function morphNames(json) { const list = listMorphs(json), node = nodeNames(json), names = namer(list.map(m => `${node.key(m.node)}/${m.name}`)); return { key: b => names.key(list.findIndex(m => m.node === b.node && m.index === b.index)), find: k => list[names.index(k)] }; }

// 撮影したサムネイルは元のファイルがないので、画像そのものを data URL で記録する
const toDataUrl = b => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return `data:${imageMime(b)};base64,${btoa(s)}`; };
function fromDataUrl(s) { try { const b = Uint8Array.from(atob(s.slice(s.indexOf(',') + 1)), c => c.charCodeAt(0)); return imageMime(b) ? b : null; } catch { return null; } }

export function saveSettings(state) {
  const { json } = state.doc, node = nodeNames(json), morph = morphNames(json), mat = materialNames(json), auto = autoMap(json);
  const bones = {}; for (const { name } of BONES) if (state.map[name] !== undefined) bones[name] = node.key(state.map[name]); else if (auto[name] !== undefined) bones[name] = null; // null は「割り当てない」
  return {
    format: 'vssemble', version: VERSION, tpose: !!state.tpose, meta: Object.fromEntries(Object.keys(defaultMeta()).map(k => [k, state.meta[k]])), ...(state.thumbnail.file && { thumbnail: state.thumbnail.captured ? toDataUrl(state.thumbnail.bytes) : state.thumbnail.file }), bones, lookAt: { type: state.lookAt.type, horizontal: state.lookAt.horizontal, vertical: state.lookAt.vertical, horizontalInput: state.lookAt.horizontalInput, verticalInput: state.lookAt.verticalInput, ...(state.lookAt.offset && { offset: state.lookAt.offset }) },
    ...(state.splits.length && { splitMorphs: state.splits.map(s => morph.key(s)) }), // 左右に分けた元のモーフ。分けたモーフは、適用するときに作り直す
    ...(state.baked.length && { bakedMorphs: state.baked.map(b => ({ morph: morph.key(b), weight: b.weight })) }), // 形を固定したモーフ
    expressions: Object.fromEntries(Object.entries(state.expressions).map(([k, e]) => [k, { ...(e.custom && { custom: true }), morphs: e.binds.map(b => ({ morph: morph.key(b), weight: b.weight })), ...(e.colorBinds.length && { materialColors: e.colorBinds.map(b => ({ material: mat.key(b.material), type: b.type, value: b.targetValue })) }), ...(e.uvBinds.length && { textureTransforms: e.uvBinds.map(b => ({ material: mat.key(b.material), scale: b.scale, offset: b.offset })) }), isBinary: e.isBinary, ...Object.fromEntries(OVERRIDES.map(o => [o, e[o]])) }])),
    springs: Object.fromEntries(state.springs.map(g => [g.kind, { on: g.on, ...Object.fromEntries(Object.keys(SPRING).map(k => [k, g[k]])), collide: g.collide, off: g.chains.filter(c => !c.on).map(c => node.key(c.nodes[0])) }])),
    colliders: Object.fromEntries(state.colliders.map(({ part, on, size }) => [part, { on, size }])),
    materials: Object.fromEntries(state.materials.map((m, i) => [mat.key(i), { shading: m.shading, shade: m.shade, alphaMode: m.alphaMode, doubleSided: m.doubleSided, look: m.look, ...(m.file && { texture: m.file }), ...(m.maps.normal.file && { normalTexture: m.maps.normal.file }), ...(m.maps.glow.file && { glowTexture: m.maps.glow.file }) }])),
  };
}

export function parseSettings(text) {
  let s; try { s = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) { throw new Error(msg`差分ファイルをJSONとして読めません（${e.message}）`); }
  if (s?.format !== 'vssemble') throw new Error(msg('差分ファイルの形式が違います（format が vssemble ではありません）'));
  if (s.version !== VERSION) throw new Error(msg`差分ファイルの版（${s.version}）に対応していません`);
  return s;
}

// 書かれている項目だけを適用する。手で書いた一部だけのファイルでもよい。見つからない名前や不正な値は state.warnings で知らせる
export function applySettings(state, s) {
  if (isVrm1(state.doc.json)) { state.warnings.push(msg('VRMには差分ファイルを適用しません。VRM自身の設定を引き継ぎます')); return; }
  const { json } = state.doc, node = nodeNames(json), mat = materialNames(json), missing = [], invalid = []; let morph = morphNames(json);
  const obj = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {}, entries = v => Object.entries(obj(v)).filter(([k]) => k !== '__proto__');
  // 値が正しければ target に入れる
  const take = (target, src, k, ok, where) => { if (!Object.hasOwn(src, k)) return; if (ok(src[k])) target[k] = src[k]; else invalid.push(`${where}.${k}`); };
  const bool = v => typeof v === 'boolean', text = v => typeof v === 'string', oneOf = (...a) => v => a.includes(v), within = (lo, hi) => v => Number.isFinite(v) && v >= lo && v <= hi;

  if (s.bones) {
    const map = {}, removed = new Set();
    for (const [k, v] of entries(s.bones)) { if (!BONES.some(b => b.name === k)) { invalid.push(`bones.${k}`); continue; } if (v === null) { removed.add(k); continue; } const i = text(v) ? node.index(v) : undefined; if (i === undefined) missing.push(part`ノード「${v}」`); else map[k] = i; }
    const used = new Set(Object.values(map)); for (const [k, i] of Object.entries(state.map)) if (map[k] === undefined && !removed.has(k) && !used.has(i)) map[k] = i;
    state.map = map; state.lookAt = defaultLookAt(map);
  }
  if (s.tpose === true) { toTPose(json, state.map); state.tpose = true; }
  for (const k of Object.keys(defaultMeta())) take(state.meta, obj(s.meta), k, k in ENUMS ? oneOf(...ENUMS[k]) : typeof defaultMeta()[k] === 'boolean' ? bool : text, 'meta');
  if (text(s.thumbnail) && s.thumbnail.startsWith('data:')) { const bytes = fromDataUrl(s.thumbnail); if (bytes) state.thumbnail = { file: CAPTURED, bytes, captured: true }; else invalid.push('thumbnail'); }
  else if (text(s.thumbnail) && s.thumbnail) { if (state.thumbnail.captured || key(s.thumbnail) !== key(state.thumbnail.file)) state.thumbnail = { file: s.thumbnail, bytes: null }; } else if (s.thumbnail !== undefined) invalid.push('thumbnail');
  take(state.lookAt, obj(s.lookAt), 'type', oneOf('bone', 'expression'), 'lookAt'); for (const k of ['horizontal', 'vertical']) take(state.lookAt, obj(s.lookAt), k, within(0, 90), 'lookAt'); take(state.lookAt, obj(s.lookAt), 'horizontalInput', within(1, 180), 'lookAt'); take(state.lookAt, obj(s.lookAt), 'verticalInput', within(1, 90), 'lookAt');
  take(state.lookAt, obj(s.lookAt), 'offset', v => Array.isArray(v) && v.length === 3 && v.every(within(-10, 10)), 'lookAt'); // 頭ボーンのローカル座標（メートル）

  for (const k of Array.isArray(s.splitMorphs) ? s.splitMorphs : []) { const hit = morph.find(k); if (hit) { splitMorph(state, hit); morph = morphNames(json); } else missing.push(part`モーフ「${k}」`); }
  if (Array.isArray(s.bakedMorphs)) state.baked = s.bakedMorphs.flatMap(b => { const hit = morph.find(b?.morph); if (!hit) missing.push(part`モーフ「${b?.morph}」`); else if (!within(-10, 10)(b.weight)) invalid.push(`bakedMorphs.${b.morph}`); else return [{ node: hit.node, index: hit.index, weight: b.weight }]; return []; });
  for (const [k, v] of entries(s.expressions)) {
    const src = obj(v), preset = PRESETS.some(p => p[0] === k), e = { ...newExpression(), ...(!preset && { custom: true }) };
    for (const m of Array.isArray(src.morphs) ? src.morphs : []) { const hit = morph.find(m?.morph); if (!hit) missing.push(part`モーフ「${m?.morph}」`); else e.binds.push({ node: hit.node, index: hit.index, weight: within(0, 1)(m.weight) ? m.weight : 1 }); }
    const pair = v => Array.isArray(v) && v.length === 2 && v.every(within(-100, 100)), onMaterial = (list, ok, add) => { for (const b of Array.isArray(src[list]) ? src[list] : []) { const material = mat.index(b?.material); if (material === undefined) missing.push(part`素材「${b?.material}」`); else if (!ok(b)) invalid.push(`expressions.${k}.${list}`); else add(material, b); } };
    onMaterial('materialColors', b => Object.hasOwn(COLOR_TYPES, b.type) && Array.isArray(b.value) && b.value.length === 4 && b.value.every(within(0, 1)), (material, b) => e.colorBinds.push({ material, type: b.type, targetValue: [...b.value] }));
    onMaterial('textureTransforms', b => pair(b.scale) && pair(b.offset), (material, b) => e.uvBinds.push({ material, scale: [...b.scale], offset: [...b.offset] }));
    take(e, src, 'isBinary', bool, `expressions.${k}`); for (const o of OVERRIDES) take(e, src, o, oneOf('none', 'block', 'blend'), `expressions.${k}`);
    state.expressions[k] = e;
  }

  // 検出はやり直し、種類ごとの値と「揺らさない」指定だけを反映する。モデルに増えたノードは揺れる
  if (s.bones || s.tpose || s.springs) state.springs = autoSprings(state.doc, state.map);
  for (const [k, v] of entries(s.springs)) {
    const g = state.springs.find(x => x.kind === k), src = obj(v); if (!g) { missing.push(part`揺れもの「${k}」`); continue; }
    take(g, src, 'on', bool, `springs.${k}`); if (g.hits.length) take(g, src, 'collide', bool, `springs.${k}`); for (const [p, max] of Object.entries(SPRING)) take(g, src, p, within(0, max), `springs.${k}`);
    for (const n of Array.isArray(src.off) ? src.off : []) { const c = g.chains.find(x => node.key(x.nodes[0]) === n); if (c) c.on = false; else missing.push(part`揺れもの「${n}」`); }
  }
  state.colliders = autoColliders(bakedDoc(state), state.map, state.springs, state.colliders);
  for (const [k, v] of entries(s.colliders)) { const p = state.colliders.find(x => x.part === k); if (!p) { missing.push(part`当たり判定「${k}」`); continue; } take(p, obj(v), 'on', bool, `colliders.${k}`); take(p, obj(v), 'size', within(0.1, 10), `colliders.${k}`); }

  for (const [k, v] of entries(s.materials)) {
    const m = state.materials[mat.index(k)], src = obj(v), at = `materials.${k}`; if (!m) { missing.push(part`素材「${k}」`); continue; }
    take(m, src, 'shading', oneOf('mtoon', 'unlit', 'pbr'), at); take(m, src, 'shade', within(0, 1), at); take(m, src, 'doubleSided', bool, at); for (const k of Object.keys(LOOK)) take(m.look, obj(src.look), k, LOOK[k], `${at}.look`); take(m, src, 'alphaMode', oneOf('OPAQUE', 'MASK', 'BLEND'), at);
    if (['OPAQUE', 'MASK', 'BLEND'].includes(src.alphaMode)) m.alphaFixed = true; // 画像を結び付けるときの自動判定より優先する
    slots(m).forEach((slot, n) => { const name = src[['texture', 'normalTexture', 'glowTexture'][n]]; if (text(name) && name && key(name) !== key(slot.file)) { if (slot.bytes) slot.embedded = { bytes: slot.bytes, file: slot.file }; slot.file = name; slot.bytes = null; } });
  }
  const few = a => a.length > 5 ? [...a.slice(0, 5), part` ほか ${a.length - 5} 件`] : a;
  if (missing.length) state.warnings.push(msg`差分ファイルにある次のものが、モデルに見つかりません: ${few(missing)}`);
  if (invalid.length) state.warnings.push(msg`差分ファイルの次の値は正しくないため、使いませんでした: ${few(invalid)}`);
}
