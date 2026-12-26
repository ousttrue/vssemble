import { openModel, attachTexture } from './project.js';
import { check, buildVrm, compose, imageMime } from './vrm.js';
import { BONES, autoMap, boneDef } from './humanoid.js';
import { PRESETS, listMorphs, morphBinds, newExpression, autoExpressions } from './expressions.js';
import { autoSprings, activeChains, setParam } from './springs.js';
import { autoColliders } from './colliders.js';
import { saveSettings, parseSettings, applySettings, settingsName, isSettings, pickSettings, CAPTURED } from './settings.js';
import { toHex, fromHex, shareLook, sharesLook, slots } from './mtoon.js';
import { listMaterials } from './materials.js';
import { listNodes } from './nodes.js';
import { boneSpans } from './bones.js';
import { missingWinks, splitBlink } from './split.js';
import { bakeMorphs, bakedDoc, unbakeMorphs } from './bake.js';
import { MUSCLES, muscleRotation, toDegrees, toRatio } from './muscles.js';
import { toTPose, inspectPose } from './pose.js';
import { LOOKS, aim, autoOffset, eyeAngles, eyeQuat, guide, toHead, toModel, lookAtOf, lookBinds, lookWeights } from './lookat.js';
import * as M from './math.js';
import { Viewer } from './viewer.js';

const $ = s => document.querySelector(s);
function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (v === undefined || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v); }
  e.append(...kids.flat(3).filter(x => x !== null && x !== undefined && x !== false)); return e;
}
let state = null, viewer = null, files = new Map(), settings = [], tab = 'humanoid', active = null, armDown = 0, shapes = true, gaze = { yaw: 0, pitch: 0, follow: false };
const muscles = new Map(); // 動きの確認用のマッスル（名前 → 度）。プレビュー専用
const opened = new Set(); // 「ヒューマノイド」で開いているグループ。パネルを作り直しても保つ
const FIRST = { detail: 'model', setup: 'humanoid' }; let lastTab = { ...FIRST }; // 上の段ごとに、最後に開いたタブ
const isModel = n => /\.(fbx|glb|vrm)$/i.test(n), isImage = n => /\.(png|jpe?g)$/i.test(n);

// ---- ファイル受け取り
const dropped = new WeakMap(), pathOf = f => dropped.get(f) ?? (f.webkitRelativePath || f.name); // ドロップしたファイルには相対パスが付かないため、別に覚えておく
async function fromDrop(dt) {
  const entries = [...dt.items].map(i => i.webkitGetAsEntry?.()).filter(Boolean); if (!entries.length) return [...dt.files];
  const out = []; const walk = async e => { if (e.isFile) { if (isModel(e.name) || isImage(e.name) || isSettings(e.name)) { const f = await new Promise((r, j) => e.file(r, j)); dropped.set(f, e.fullPath.replace(/^\//, '')); out.push(f); } return; } const rd = e.createReader(); for (;;) { const b = await new Promise((r, j) => rd.readEntries(r, j)); if (!b.length) break; for (const x of b) await walk(x); } };
  for (const e of entries) await walk(e); return out;
}
async function receive(list) {
  notice(''); const models = list.filter(f => isModel(f.name)), images = list.filter(f => isImage(f.name)), configs = list.filter(f => isSettings(f.name));
  try {
    if (models.length) { files = new Map(); settings = configs; } for (const f of images) files.set(f.name.toLowerCase().normalize('NFC'), f);
    if (models.length === 1) await open(models[0]);
    else if (models.length > 1) choose(models);
    else if (configs.length && state) { applySettings(state, parseSettings(await configs[0].text())); await linkTextures(); await refresh(true); renderPanel(); notice(`${configs[0].name} を適用しました`); }
    else if (images.length && state) { if (!await linkTextures()) notice('モデルが参照するファイル名と一致する画像がありません。「素材」タブで個別に指定できます。'); await refresh(); renderPanel(); }
    else notice(images.length || configs.length ? '先にFBXかGLBを読み込んでください。' : 'FBX、GLB、PNG、JPEGのいずれかを選んでください。');
  } catch (e) { fail(e); }
}
function choose(models) {
  const d = $('#chooser'); d.replaceChildren(h('h2', {}, '読み込むモデルを選択'), h('div', { className: 'choices' }, models.map(f => h('button', { onclick: () => { d.close(); open(f).catch(fail); } }, h('span', {}, f.name), h('small', {}, `${(f.size / 1024).toFixed(0)} KB`)))), h('button', { className: 'quiet', onclick: () => d.close() }, 'キャンセル')); d.showModal();
}
async function open(f) {
  document.body.classList.add('busy');
  try {
    const next = await openModel(f.name, await f.arrayBuffer()), config = settings[pickSettings(settings.map(pathOf), pathOf(f))];
    if (config) try { applySettings(next, parseSettings(await config.text())); next.settings = config.name; } catch (e) { next.warnings.push(`${config.name}: ${e.message}`); }
    else if (settings.length) next.warnings.push(`差分ファイルの名前か場所がモデルと合わないため、使いませんでした（同じフォルダの ${settingsName(f.name)} か vssemble.json を使います）`);
    next.lookAt.initial = next.lookAt.offset; state = next; gaze = { yaw: 0, pitch: 0, follow: false }; armDown = 0; active = null; tab = 'humanoid'; lastTab = { ...FIRST }; muscles.clear(); opened.clear();
    viewer ??= new Viewer($('#view')); viewer.weights = []; viewer.rotations = new Map(); viewer.swing = null; $('#arms').value = 0;
    await linkTextures(); document.body.classList.add('loaded'); await refresh(true); renderPanel();
  } finally { document.body.classList.remove('busy'); }
}
async function linkTextures() { let n = 0; // 差分ファイルで指定された画像がなければ、モデルに埋め込まれた画像に戻す
  for (const m of [...state.materials.flatMap(slots), state.thumbnail]) { const f = m.file && !m.bytes && files.get(m.file.toLowerCase().normalize('NFC')); if (f) { const b = new Uint8Array(await f.arrayBuffer()); if (!imageMime(b)) continue; n += attachTexture(state, m.file, b); const mats = state.materials.filter(x => x.bytes === b && !x.alphaFixed); if (mats.length) await detectAlpha(mats, b); } }
  for (const m of state.materials.flatMap(slots)) { if (!m.bytes && m.embedded) Object.assign(m, m.embedded); delete m.embedded; }
  const read = new Map(); for (const t of state.sources?.flat() ?? []) { const key = t.file.toLowerCase().normalize('NFC'), f = !t.bytes && files.get(key); if (!f) continue; if (!read.has(key)) read.set(key, new Uint8Array(await f.arrayBuffer())); if (imageMime(read.get(key))) t.bytes = read.get(key); } // 「モデル詳細」に出す元の画像
  return n; }
async function detectAlpha(mats, bytes) {
  const im = await createImageBitmap(new Blob([bytes], { type: imageMime(bytes) }), { premultiplyAlpha: 'none' }), s = Math.min(1, 1024 / Math.max(im.width, im.height)), c = new OffscreenCanvas(Math.max(1, im.width * s | 0), Math.max(1, im.height * s | 0)), x = c.getContext('2d'); x.imageSmoothingEnabled = false; x.drawImage(im, 0, 0, c.width, c.height); im.close();
  const d = x.getImageData(0, 0, c.width, c.height).data; let clear = 0, mid = 0; for (let i = 3; i < d.length; i += 4) { if (d[i] < 8) clear++; else if (d[i] < 247) mid++; }
  for (const m of mats) m.alphaMode = !clear && !mid ? 'OPAQUE' : mid > clear * 0.5 ? 'BLEND' : 'MASK';
}
async function refresh(frame) { if (!state) return; viewer.humanNodes = new Set(Object.values(state.map)); await viewer.load(compose(state), frame); applyPose(); showGuide(); status(); }
const notice = t => { $('#notice').textContent = t; $('#notice').hidden = !t; };
const fail = e => { console.error(e); notice(e.message || '読み込みに失敗しました'); };

// ---- 検査と書き出し
function status() {
  if (!state) return; const { errors, warnings } = check(state), all = [...errors.map(t => ['error', t]), ...[...state.warnings, ...warnings].map(t => ['warn', t])];
  $('#issues').replaceChildren(...all.map(([k, t]) => h('li', { className: k }, h('b', {}, k === 'error' ? '要修正' : '確認'), ' ', t))); $('#issues').hidden = !all.length;
  $('#export').title = isVrm() ? '' : `差分ファイル（${settingsName(state.name)}）も一緒に保存します`; $('#export').disabled = errors.length > 0; $('#ready').textContent = errors.length ? `書き出すには ${errors.length} 件の修正が必要です` : 'VRM 1.0として書き出せます';
  for (const [k, re] of [['springs', /^揺れもの/], ['humanoid', /^(?!揺れもの).*(ボーン|スキン|左|右|胸|向い)/], ['meta', /入力|URL/]]) document.querySelector(`[data-tab=${k}]`)?.classList.toggle('bad', errors.some(e => re.test(e)));
  $('[data-group=setup]').classList.toggle('bad', errors.length > 0); // 「モデル詳細」を見ていても気付けるようにする
}
function download(blob, name) { const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); return a; }
const isVrm = () => state.info.format.startsWith('VRM');
const diffBlob = () => new Blob([JSON.stringify(saveSettings(state), null, 2)], { type: 'application/json' });
function saveDiff() { const a = download(diffBlob(), settingsName(state.name)); $('#ready').textContent = `${a.download} を保存しました`; }
function exportVrm() { // VRM を読み込んだときは、VRM 自身が設定を持つので差分ファイルは付けない
  try { const blob = new Blob([buildVrm(state)], { type: 'model/gltf-binary' }), diff = isVrm() ? null : diffBlob(), a = download(blob, (state.meta.name.trim().replace(/[\\/:*?"<>|]/g, '_') || 'avatar') + '.vrm'), b = diff && download(diff, settingsName(state.name)); notice(''); $('#ready').textContent = `${a.download}（${(blob.size / 1048576).toFixed(2)} MB）${b ? `と ${b.download} ` : ''}を書き出しました`; } catch (e) { fail(e); }
}

// ---- パネル
// slot は画像の枠、has は画像があるか、use は読めることを確かめて使う処理
const picker = (label, slot, has, use) => h('div', { className: 'field' }, h('span', {}, label), h('span', { className: !has && (slot.file || slot.maps) ? 'missing' : '' }, slot.file ? `${slot.file}${slot.bytes ? '' : '（未読み込み）'}` : has ? 'モデルに内蔵' : 'なし'), h('label', { className: 'button' }, '画像を選ぶ', h('input', { type: 'file', accept: '.png,.jpg,.jpeg', 'aria-label': `${label}の画像を選ぶ`, onchange: async ev => {
  const f = ev.target.files[0]; if (!f) return; const b = new Uint8Array(await f.arrayBuffer()); if (!imageMime(b)) return notice('PNGかJPEGを選んでください。'); try { await use(b); slot.bytes = b; slot.file = f.name; notice(''); await refresh(); renderPanel(); } catch { notice('この画像は読み込めませんでした。'); } } })));
const decode = async b => (await createImageBitmap(new Blob([b], { type: imageMime(b) }))).close();
const field = (label, control, hint) => h('label', { className: 'field' }, h('span', {}, label), control, hint && h('small', {}, hint));
const select = (opts, val, on) => { const s = h('select', { onchange: e => on(e.target.value) }, opts.map(([v, t]) => h('option', { value: v }, t))); s.value = val; return s; };
const toggle = (label, val, on) => h('label', { className: 'check' }, h('input', { type: 'checkbox', checked: val, onchange: e => on(e.target.checked) }), h('span', {}, label));
function preview(name) { active = name; showFace(); }
const lookNow = () => lookAtOf(state.doc.json, state.map, state.lookAt), looking = () => gaze.yaw || gaze.pitch;
function showFace() {
  viewer.setWeights(state.expressions[active]?.binds ?? (looking() && state.lookAt.type === 'expression' ? lookBinds(state.expressions, lookWeights(lookNow(), gaze.yaw, gaze.pitch)) : []));
}
function gazeText() {
  const { map, expressions } = state, bone = state.lookAt.type === 'bone';
  if (bone && (map.leftEye === undefined || map.rightEye === undefined)) return '「ヒューマノイド」タブで左右の目を割り当てると動きます。';
  if (!bone && !LOOKS.some(k => expressions[k]?.binds.length)) return '「表情」タブの「視線」にモーフを割り当てると動きます。';
  if (!looking()) return '正面を見ています。';
  const look = lookNow(), dir = (v, a, b) => `${!v ? '' : v > 0 ? a + ' ' : b + ' '}${Math.abs(v).toFixed(1)}°`, name = k => PRESETS.find(p => p[0] === k)[1];
  if (bone) { const a = eyeAngles(look, gaze.yaw, gaze.pitch); return [['左目', a.leftEye], ['右目', a.rightEye]].map(([t, x]) => `${t}：左右 ${dir(x.yaw, '左', '右')}、上下 ${dir(x.pitch, '下', '上')}`).join(' / '); }
  return Object.entries(lookWeights(look, gaze.yaw, gaze.pitch)).map(([k, w]) => `${name(k)} ${w.toFixed(2)}${expressions[k]?.binds.length ? '' : '（モーフなし）'}`).join(' / ');
}
function gazePanel() {
  const { json } = state.doc, { map, lookAt } = state, eyes = map.leftEye !== undefined && map.rightEye !== undefined;
  const axis = (t, k) => { const v = () => toModel(json, map, lookNow().offsetFromHeadBone)[k] * 100, max = Math.max(20, Math.ceil(Math.abs(v()))), o = h('output', {}), i = h('input', { type: 'range', min: -max, max, step: 0.1, 'aria-label': `基準位置の${t}`, oninput: () => { const p = toModel(json, map, lookNow().offsetFromHeadBone); p[k] = +i.value / 100; moveOrigin(toHead(json, map, p)); } }); return { el: h('label', { className: 'slide' }, h('span', {}, t), i, o), show: () => { const x = v(); i.value = x; o.textContent = (Math.round(x * 10) / 10 || 0).toFixed(1); } }; };
  const axes = [axis('左右', 0), axis('上下', 1), axis('前後', 2)];
  const reset = h('button', { title: 'モデルを読み込んだときの位置に戻します', onclick: () => moveOrigin(lookAt.initial) }, '初期位置に戻す');
  const origin = map.head === undefined ? [h('h2', {}, '視線の基準位置'), h('p', {}, '「ヒューマノイド」タブで頭を割り当てると設定できます。')] : [h('h2', {}, '視線の基準位置'), h('p', { className: 'sub' }, '見る相手への方向を測る起点です。ふつうは両目の中点に置きます。プレビューの十字で確認できます。'), axes.map(a => a.el), h('p', { className: 'sub' }, '頭のボーンからの距離（cm）です。+ がモデルの左、上、前です。動かしても見る相手の位置（オレンジの線の先）は変わらないので、Yaw / Pitch と目の向きの変化を確かめられます。'),
    h('div', { className: 'actions' }, h('button', { onclick: () => moveOrigin(lookAt.raw?.offset || lookAt.initial ? autoOffset(json, map) : undefined) }, eyes ? '両目の中点に合わせる' : '頭の 6 cm 上に合わせる'), reset)];
  const row = (t, k, a, b) => { const out = h('output', {}), i = h('input', { type: 'range', step: 0.1, 'aria-label': t, oninput: () => { gaze[k] = +i.value; gaze.follow = false; gaze.target = null; showGaze(); } }); return { el: h('label', { className: 'slide' }, h('span', {}, t), i, out), show: () => { const look = lookNow(), max = Math.max(1, look[a].inputMaxValue ?? 90, look[b].inputMaxValue ?? 90), v = Math.round(gaze[k] * 10) / 10 || 0; i.min = -max; i.max = max; i.value = v; out.textContent = `${v}°`; } }; };
  const rows = [row('Yaw', 'yaw', 'rangeMapHorizontalInner', 'rangeMapHorizontalOuter'), row('Pitch', 'pitch', 'rangeMapVerticalDown', 'rangeMapVerticalUp')], follow = toggle('カーソルを目で追う', gaze.follow, v => { gaze.follow = v; }), text = h('p', { className: 'sub' });
  gazeView = () => { [...rows, ...axes].forEach(r => r.show()); reset.disabled = lookAt.offset === lookAt.initial; follow.firstChild.checked = gaze.follow; text.textContent = gazeText(); }; gazeView();
  return [origin, h('h2', {}, '視線の動かし方'), field('方式', select([['bone', '目のボーンを回す'], ['expression', '視線の表情を使う']], lookAt.type, v => { lookAt.type = v; showGaze(); renderPanel(); })),
    [['horizontalInput', '左右が最大になる Yaw', 1, 180], ['horizontal', '左右の最大角度', 0, 90], ['verticalInput', '上下が最大になる Pitch', 1, 90], ['vertical', '上下の最大角度', 0, 90]].filter(([k]) => lookAt.type === 'bone' || k.endsWith('Input')).map(([k, t, min, max]) => field(t, h('input', { type: 'number', min, max, value: lookAt[k], onchange: ev => { const v = ev.target.valueAsNumber; if (Number.isFinite(v)) lookAt[k] = Math.max(min, Math.min(max, v)); ev.target.value = lookAt[k]; const g = { horizontalInput: 'yaw', verticalInput: 'pitch' }[k]; if (g && !gaze.follow && Math.abs(gaze[g]) > lookAt[k]) { gaze[g] = Math.sign(gaze[g]) * lookAt[k]; gaze.target = null; } showGaze(); } }))),
    h('p', { className: 'sub' }, lookAt.type === 'bone' ? 'Yaw / Pitch がこの値になると、目が最大角度まで回ります。小さくすると、少しの視線でもよく動きます。' : 'Yaw / Pitch がこの値になると、視線の表情が最大になります。小さくすると、少しの視線でもよく動きます。'),
    h('h2', {}, '動きを確認'), toggle('方向の線を表示', guides, v => { guides = v; showGaze(); }), h('ul', { className: 'legend' }, h('li', { className: 'input' }, '実線：入力した Yaw / Pitch の方向'), lookAt.type === 'bone' && h('li', { className: 'actual' }, '点線：左右の目が実際に向く方向')), follow, rows.map(r => r.el), text, h('button', { onclick: () => { gaze = { yaw: 0, pitch: 0, follow: false }; showGaze(); } }, '正面に戻す'), h('p', { className: 'sub' }, 'VRM に入力する、見る相手の方向です。Yaw は + がモデルの左、Pitch は + が下です。スライダーの端で、目の動きが最大になります。書き出しには影響しません。')];
}
let gazeView = null, guides = true;
// 見る相手の位置。Yaw / Pitch で決めたときは、線の先にいるとみなす
const eyeOrigin = () => { const w = viewer.world[state.map.head]; return w && M.point(w, lookNow().offsetFromHeadBone); }, reach = () => Math.max(0.05, (viewer.world[state.map.head]?.[13] ?? 1.4) * 0.25);
function moveOrigin(offset) { // 相手を動かさずに基準位置を変え、Yaw / Pitch を求め直す
  const o = eyeOrigin(), d = M.dir(M.qmat(eyeQuat(gaze)), [0, 0, reach()]), target = gaze.target ?? o.map((v, k) => v + d[k]);
  state.lookAt.offset = offset; Object.assign(gaze, aim(eyeOrigin(), target), { target }); showGaze();
}
function showGuide() { const w = viewer.world; viewer.guide = tab === 'gaze' && guides ? guide(lookNow(), w, state.map, gaze.yaw, gaze.pitch, reach(), gaze.target ? Math.hypot(...M.sub(gaze.target, eyeOrigin())) : undefined) : null; viewer.draw(); }
function showGaze() { applyPose(); showGuide(); showFace(); gazeView?.(); }
let pointer = null;
function follow(e) { // 描画は1フレームに1回にまとめる
  if (!gaze.follow) return; if (!pointer) requestAnimationFrame(() => { const p = pointer; pointer = null; const w = state && viewer.world[state.map.head]; if (!gaze.follow || !w) return; const o = eyeOrigin(), target = viewer.pointAt(p, o); Object.assign(gaze, aim(o, target), { target }); showGaze(); }); pointer = e;
}

const panels = {
  model() {
    const j = state.doc.json, p = inspectPose(j, state.map); let v = 0, t = 0; const seen = new Set();
    for (const m of j.meshes) for (const x of m.primitives) { if (!seen.has(x.attributes.POSITION)) { seen.add(x.attributes.POSITION); v += j.accessors[x.attributes.POSITION].count; } t += (x.indices !== undefined ? j.accessors[x.indices].count : j.accessors[x.attributes.POSITION].count) / 3; }
    const row = (a, b) => [h('dt', {}, a), h('dd', {}, b)], n = x => Math.round(x).toLocaleString();
    return [h('h2', {}, '読み込んだモデル'), h('dl', {}, row('ファイル', state.name), row('形式', state.info.format), row('頂点 / 三角形', `${n(v)} / ${n(t)}`), row('割り当て済みボーン', `${Object.keys(state.map).length} 本`), row('モーフ', `${listMorphs(j).length} 個`), p.headY !== null && row('頭ボーンの高さ', `${p.headY.toFixed(2)} m`))];
  },
  basic() {
    return [h('h2', {}, '差分ファイル'), isVrm() ? h('p', { className: 'sub' }, 'VRM は設定を自身の中に持っているので、差分ファイルは使いません。編集した内容は「VRMを書き出す」で残せます。') : [h('p', {}, state.settings ? `${state.settings} を適用しています。` : '「VRMセットアップ」の内容を、元のモデルとは別に記録するファイルです。次に同じモデルを読み込むときに使えます。'), h('button', { onclick: saveDiff }, '差分を保存'), h('p', { className: 'sub' }, '「VRMを書き出す」でも、VRM と一緒に保存します。ブラウザが複数ファイルのダウンロードの許可を求めたら、許可してください。'), h('p', { className: 'sub' }, `${settingsName(state.name)} をモデルと同じフォルダに置き、「フォルダを開く」で読み込むと自動で適用します。なければ vssemble.json を使います。`)]];
  },
  nodes() { // 元の glTF のノードの木。選ぶとプレビューで強調する
    const nodes = listNodes(state.doc, state.map), n = v => v.toLocaleString(), row = (a, b) => [h('dt', {}, a), h('dd', {}, b)]; let open = null;
    const close = () => { open?.button.setAttribute('aria-pressed', 'false'); open?.info.remove(); open = null; viewer.highlight = -1; };
    const rows = nodes.map(x => { const button = h('button', { className: x.vertices ? '' : 'unused', 'aria-pressed': 'false', onclick: () => {
      const same = open?.button === button; close(); if (!same) { const info = h('dl', {}, row('親', x.parent || 'なし'), row('位置（m）', x.position.map(v => (Math.round(v * 1000) / 1000 || 0).toFixed(3)).join(', ')), x.bone && row('ボーン', x.bone), row('ジョイント', x.joint ? `${n(x.vertices)} 頂点にウェイト` : 'ではない'), x.meshes.length > 0 && row('影響するメッシュ', x.meshes.join('、'))); el.append(info); button.setAttribute('aria-pressed', 'true'); open = { button, info }; viewer.highlight = x.node; } viewer.draw(); } }, h('span', {}, x.name), x.bone && h('i', {}, x.bone), h('small', {}, x.mesh ? 'メッシュ' : x.joint ? n(x.vertices) : '–'));
      button.style.paddingLeft = `${8 + Math.min(x.depth, 16) * 10}px`; const el = h('li', {}, button); return { x, el, button }; });
    const none = h('p', { hidden: true }, '一致するノードがありません。'), norm = s => s.normalize('NFKC').toLowerCase();
    const filter = h('input', { type: 'search', placeholder: '名前で絞り込む', 'aria-label': 'ノードを名前で絞り込む', oninput: () => { const q = norm(filter.value.trim()); for (const r of rows) r.el.hidden = !norm(`${r.x.name}\n${r.x.bone}`).includes(q); none.hidden = rows.some(r => !r.el.hidden); if (open?.button.parentElement.hidden) { close(); viewer.draw(); } } });
    return [h('h2', {}, `ノード（${n(nodes.length)} 個）`), h('p', { className: 'sub' }, `選ぶと、プレビューで赤く表示します。緑の文字は、割り当て済みのボーンです。右の数字は、ジョイント（${n(nodes.filter(x => x.joint).length)} 個）のウェイトがある頂点の数です。`), filter, none, h('ul', { className: 'tree' }, rows.map(r => r.el))];
  },
  morphs(start) { // start は、固定を取り消したときに戻すスライダーの値。 モーフを1つずつ動かす。固定しなければプレビュー専用で、タブを離れると初期値に戻る
    const morphs = listMorphs(state.doc.json).map(m => state.baked.length ? { ...m, initial: 0 } : m); if (!morphs.length) return [h('h2', {}, 'モーフ'), h('p', {}, 'このモデルにはモーフがありません。')];
    const values = new Map(); let raf = 0; const show = () => { raf ||= requestAnimationFrame(() => { raf = 0; if (tab === 'morphs') viewer.setWeights(morphBinds(values)); }); };
    const fix = h('button', { onclick: () => { bakeMorphs(state, values); rebuild(); } }, '今の形を固定（bake）'), rebuild = async start => { viewer.weights = []; refit(); await refresh(); renderPanel(start); };
    const rows = morphs.map(m => { const from = start?.get(`${m.node}:${m.index}`) ?? m.initial, out = h('output', {}), input = h('input', { type: 'range', min: Math.min(0, m.initial, from), max: Math.max(1, m.initial, from), step: 0.01, 'aria-label': `${m.name}（${m.mesh}）`, oninput: () => set(+input.value) });
      const set = v => { values.set(m, v); input.value = v; out.textContent = v.toFixed(2); fix.disabled = ![...values].some(([k, x]) => x || k.initial); show(); }; set(from); return { m, set, el: h('label', { className: 'slide morph' }, h('span', {}, m.name), input, out) }; });
    const groups = [...new Set(morphs.map(m => m.node))].map(node => { const own = rows.filter(r => r.m.node === node); return { own, el: h('details', { open: true }, h('summary', {}, `${own[0].m.mesh || `node_${node}`}（${own.length} 個）`), own.map(r => r.el)) }; });
    const none = h('p', { hidden: true }, '一致するモーフがありません。'), norm = s => s.normalize('NFKC').toLowerCase();
    const filter = h('input', { type: 'search', placeholder: '名前で絞り込む', 'aria-label': 'モーフを名前で絞り込む', oninput: () => { const q = norm(filter.value.trim()); for (const r of rows) r.el.hidden = !norm(r.m.name).includes(q); for (const g of groups) g.el.hidden = g.own.every(r => r.el.hidden); none.hidden = groups.some(g => !g.el.hidden); } });
    return [h('div', { className: 'head' }, h('h2', {}, `モーフ（${morphs.length} 個）`), h('button', { className: 'quiet', onclick: () => rows.forEach(r => r.set(r.m.initial)) }, 'すべて初期値に戻す')), h('p', { className: 'sub' }, 'モーフを1つずつ動かして確認できます。固定しなければ、書き出しには影響しません。'),
      h('section', { className: 'card' }, h('p', { className: 'sub' }, 'スライダーで作った形を、すべてのスライダーが 0 のときの形にします。服の丈など、変形した状態の VRM を書き出すときに使います。'), fix,
        state.baked.length > 0 && [h('p', {}, '固定済み：', state.baked.filter(b => b.weight).map(b => `${morphs.find(m => m.node === b.node && m.index === b.index).name} ${+b.weight.toFixed(2)}`).join('、') || 'すべて 0'), h('button', { onclick: () => rebuild(unbakeMorphs(state, values)) }, '固定を取り消す')]), filter, none, groups.map(g => g.el)];
  },
  source() { // 読み込んだ時点の値。編集は「VRMセットアップ」の「素材」で行う
    const list = listMaterials(state); if (!list.length) return [h('h2', {}, 'マテリアル'), h('p', {}, 'このモデルにはマテリアルがありません。')];
    const row = (t, ...v) => [h('dt', {}, t), h('dd', {}, v)], num = v => String(+v.toFixed(3)), KIND = { fbx: 'FBX の材質', mtoon: 'トゥーン（MToon）', unlit: '陰影なし（Unlit）', pbr: '写実的（PBR）' };
    const color = (t, c) => { const hex = toHex(c.map(v => Math.max(0, Math.min(1, v)))), s = h('span', { className: 'swatch' }); s.style.backgroundColor = hex; return row(t, s, hex); };
    const image = t => { const size = h('small', {}), none = s => h('div', { className: 'none' }, s), src = t.bytes ? URL.createObjectURL(new Blob([t.bytes], { type: imageMime(t.bytes) ?? '' })) : t.uri, done = () => { if (t.bytes) URL.revokeObjectURL(src); };
      return h('li', {}, src ? h('img', { alt: `${t.label}の画像`, onload: e => { size.textContent = `${e.target.naturalWidth} × ${e.target.naturalHeight}`; done(); }, onerror: e => { e.target.replaceWith(none('表示できない画像')); done(); }, src }) : none(t.unsupported ? '未対応の形式' : '未読み込み'), h('b', {}, t.label), t.file && h('span', {}, t.file), size); };
    return [h('h2', {}, `マテリアル（${list.length} 個）`), h('p', { className: 'sub' }, `読み込んだ時点の値です${state.info.vrm0 ? '（VRM 0.x の値は 1.0 の形に換算しています）' : ''}。変更は「VRMセットアップ」の「素材」で行います。`),
      list.map(m => { const l = m.look, fbx = m.kind === 'fbx', glows = l.glowColor.some(v => v > 0); return h('section', { className: 'card' }, h('h3', {}, m.name), h('dl', {}, row('種類', KIND[m.kind]), row('使用メッシュ', m.meshes.join('、') || 'なし'), row('三角形', Math.round(m.triangles).toLocaleString()),
        !(fbx && m.textures.some(t => t.label === '基本色')) && color('基本色', m.color), m.shade && color('影の色', m.shade), glows && [color('発光の色', l.glowColor), l.glowStrength !== 1 && row('発光の強さ', num(l.glowStrength))],
        m.kind === 'pbr' && [row('金属 / 粗さ', `${num(m.metallic)} / ${num(m.roughness)}`)], m.kind === 'mtoon' && row('輪郭線', l.outlineMode === 'none' ? 'なし' : l.outlineMode === 'worldCoordinates' ? `${num(l.outlineWidth * 1000)} mm` : `画面の ${num(l.outlineWidth * 100)}%`),
        row('透明', { OPAQUE: '不透明', MASK: `切り抜き（しきい値 ${num(m.cutoff)}）`, BLEND: '半透明' }[m.alphaMode] ?? m.alphaMode), m.alpha < 1 && row('不透明度', num(m.alpha)), !fbx && row('裏面', m.doubleSided ? '表示する' : '表示しない')),
        m.textures.length ? h('ul', { className: 'textures' }, m.textures.map(image)) : h('p', { className: 'sub' }, 'テクスチャはありません。')); })];
  },
  humanoid() {
    const pose = h('p', {}), showPose = () => { const max = Math.max(0, ...Object.values(inspectPose(state.doc.json, state.map).angles)); pose.textContent = `Tポーズからのずれは最大 ${max.toFixed(1)}° です。${max > 15 ? '補正をおすすめします。' : 'そのまま使えます。'}`; };
    const nodes = state.doc.json.nodes.map((n, i) => [String(i), n.name ?? `node_${i}`]).filter(([i]) => state.doc.json.nodes[i].mesh === undefined);
    const reset = [], sliders = [], muscle = (b, m) => { const out = h('output', {}), input = h('input', { type: 'range', min: m.min ? -1 : 0, max: m.max ? 1 : 0, step: 0.01, title: `${m.key}（+ で${m.positive}）。ダブルクリックで 0° に戻します`, 'aria-label': `${b.label}の${m.label}`, onfocus: () => mark(b.name), oninput: () => set(Math.round(toDegrees(m, +input.value) * 10) / 10), ondblclick: () => set(0) });
      const show = v => { input.value = toRatio(m, v); out.textContent = `${v}°`; input.setAttribute('aria-valuetext', out.textContent); }, set = v => { if (v) muscles.set(m.key, v); else muscles.delete(m.key); show(v); applyPose(); }; show(muscles.get(m.key) ?? 0); reset.push(() => show(0));
      return h('label', { className: 'slide muscle' }, h('span', {}, m.label, h('small', {}, m.name)), input, out); };
    const rows = [], mark = name => { const s = boneSpans(state.doc.json, state.map).get(name); viewer.highlight = s?.head ?? -1; viewer.highlightTail = s?.tail; viewer.draw(); };
    const showSpans = () => { const spans = boneSpans(state.doc.json, state.map), name = i => state.doc.json.nodes[i].name ?? `node_${i}`; for (const [b, el] of sliders) el.hidden = !spans.has(b.name); // 1つ変えると、ほかのボーンの tail も変わる
      for (const [b, out] of rows) { const s = spans.get(b.name); out.hidden = !s; if (s) out.textContent = s.tail === null ? 'tail なし' : `→ ${s.tailBone ? `${boneDef.get(s.tailBone).label}（${name(s.tail)}）` : name(s.tail)}　${(s.length * 100).toFixed(1)}\u00a0cm`; } };
    const row = b => { const out = h('small', {}); rows.push([b, out]); const s = select([['', '（なし）'], ...nodes], String(state.map[b.name] ?? ''), v => { if (v === '') delete state.map[b.name]; else state.map[b.name] = +v; if (b.name === 'head') { delete state.lookAt.offset; delete state.lookAt.initial; } refit(); viewer.humanNodes = new Set(Object.values(state.map)); mark(b.name); showSpans(); showPose(); s.closest('.bone').classList.toggle('missing', b.required && v === ''); applyPose(); status(); }); s.addEventListener('focus', () => mark(b.name));
      const el = h('div', {}, (MUSCLES.get(b.name) ?? []).map(m => muscle(b, m))); sliders.push([b, el]);
      return [h('label', { className: 'bone' + (b.required && state.map[b.name] === undefined ? ' missing' : '') }, h('span', {}, b.label, b.required && h('i', {}, '必須')), s, out), el]; };
    const g = (t, f) => h('details', { open: opened.has(t), ontoggle: e => { if (e.target.open) opened.add(t); else opened.delete(t); } }, h('summary', {}, t), BONES.filter(f).map(row));
    const groups = [g('体幹と頭', b => !/^(left|right)/.test(b.name) || /Eye/.test(b.name)), g('左半身', b => /^left/.test(b.name) && !b.finger && !/Eye/.test(b.name)), g('右半身', b => /^right/.test(b.name) && !b.finger && !/Eye/.test(b.name)), g('左手の指', b => /^left/.test(b.name) && b.finger), g('右手の指', b => /^right/.test(b.name) && b.finger)]; showSpans(); showPose();
    return [h('h2', {}, '初期姿勢'), pose, h('p', { className: 'sub' }, '補正すると正面を+Zに向け、腕と脚をまっすぐに直します。'), h('button', { onclick: async () => { toTPose(state.doc.json, state.map); state.tpose = true; await refresh(true); renderPanel(); } }, '姿勢を補正'),
      h('div', { className: 'head' }, h('h2', {}, '動きで確認'), h('button', { className: 'quiet', onclick: () => { muscles.clear(); reset.forEach(f => f()); applyPose(); } }, 'すべて 0° に戻す')), h('p', { className: 'sub' }, '各ボーンのスライダー（マッスル）で関節を動かします。すべて 0° が T-Pose です。0° で腕が真横、脚が真下に伸び、左右に同じ値を入れて鏡像になれば、T-Pose は正しくできています。プレビュー専用で、書き出しには影響しません。'),
      h('div', { className: 'head' }, h('h2', {}, 'ボーンの割り当て'), h('button', { className: 'quiet', onclick: () => { state.map = autoMap(state.doc.json); viewer.highlight = -1; refit(); refresh(); renderPanel(); } }, '自動でやり直す')), h('p', { className: 'sub' }, 'head になるノードを選びます。下の行は tail と長さで、tail は次のボーンの head から自動で決まります。項目を選ぶと、head から tail までがプレビューで赤く表示されます。'), groups];
  },
  expressions() {
    const morphs = listMorphs(state.doc.json); if (!morphs.length) return [h('h2', {}, '表情'), h('p', {}, 'このモデルにはモーフがないため、表情を設定できません。')];
    const id = m => `${m.node}:${m.index}`, multi = new Set(morphs.map(m => m.node)).size > 1, label = m => multi ? `${m.name}（${m.mesh}）` : m.name;
    const names = Object.keys(state.expressions), cur = active && state.expressions[active] ? active : names[0]; if (cur !== active) preview(cur);
    const e = state.expressions[cur], info = PRESETS.find(p => p[0] === cur), show = () => { showFace(); status(); };
    const chips = g => h('div', { className: 'chips' }, h('span', {}, g), h('div', {}, names.filter(n => g === '追加' ? state.expressions[n].custom : PRESETS.find(p => p[0] === n)?.[2] === g).map(n => h('button', { className: (n === cur ? 'on' : '') + (state.expressions[n].binds.length || state.expressions[n].extra ? '' : ' empty'), 'aria-pressed': String(n === cur), title: n, onclick: () => { preview(n); renderPanel(); } }, PRESETS.find(p => p[0] === n)?.[1] ?? n))));
    const ov = (k, t) => field(t, select([['none', '抑制しない'], ['block', '止める'], ['blend', '弱める']], e[k], v => { e[k] = v; show(); }));
    const lack = missingWinks(state).map(k => PRESETS.find(p => p[0] === k)[1]), split = lack.length > 0 && h('section', { className: 'card' }, h('p', { className: 'sub' }, `まばたきの「${lack.join('」「')}」がありません。「両目」のモーフを顔の中心で左右に分けて作れます。`),
      h('button', { onclick: async () => { try { const made = splitBlink(state); notice(''); preview(made[0]); await refresh(); renderPanel(); } catch (x) { fail(x); } } }, 'モーフの左右分割版を生成'));
    const nameInput = h('input', { placeholder: '新しい表情の名前', 'aria-label': '新しい表情の名前' });
    return [h('div', { className: 'head' }, h('h2', {}, '表情'), h('button', { className: 'quiet', onclick: () => { state.expressions = autoExpressions(state.doc); preview('happy'); status(); renderPanel(); } }, '自動でやり直す')),
      ['感情', '口', 'まばたき', '視線', 'その他'].map(chips), names.some(n => state.expressions[n].custom) && chips('追加'), split,
      h('form', { className: 'add', onsubmit: ev => { ev.preventDefault(); const n = nameInput.value.trim(); if (!n) return; if (state.expressions[n]) return notice('同じ名前の表情があります。'); notice(''); state.expressions[n] = { ...newExpression(), custom: true }; preview(n); renderPanel(); } }, nameInput, h('button', { className: 'quiet' }, '追加')),
      h('section', { className: 'card' }, h('div', { className: 'head' }, h('h3', {}, `${info ? `${info[2] === 'その他' ? '' : info[2] + '：'}${info[1]}` : cur}`), info ? h('code', {}, cur) : h('button', { className: 'quiet', onclick: () => { delete state.expressions[cur]; preview('happy'); renderPanel(); } }, 'この表情を削除')),
        e.extra && h('p', { className: 'sub' }, '元のVRMの、色やテクスチャを変える設定を引き継ぎます（プレビューには表示されません）。'), !e.binds.length && !e.extra && h('p', { className: 'sub' }, 'モーフが割り当てられていません。空のプリセットは書き出されません。'),
        e.binds.map((b, i) => { const out = h('output', {}, b.weight.toFixed(2)); return h('div', { className: 'bind' }, select(morphs.map(m => [id(m), label(m)]), id(b), v => { [b.node, b.index] = v.split(':').map(Number); show(); }), h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: b.weight, 'aria-label': 'ウェイト', oninput: ev => { b.weight = +ev.target.value; out.textContent = b.weight.toFixed(2); show(); } }), out, h('button', { className: 'quiet', 'aria-label': 'モーフを外す', onclick: () => { e.binds.splice(i, 1); show(); renderPanel(); } }, '外す')); }),
        h('button', { onclick: () => { const m = morphs.find(m => !e.binds.some(b => id(b) === id(m))); if (m) e.binds.push({ node: m.node, index: m.index, weight: 1 }); show(); renderPanel(); } }, 'モーフを追加'),
        h('details', {}, h('summary', {}, '他の動きとの重なり'), ov('overrideBlink', 'まばたき'), ov('overrideLookAt', '視線'), ov('overrideMouth', '口の動き'), toggle('オンかオフだけで切り替える', e.isBinary, v => { e.isBinary = v; show(); }))),];
  },
  gaze: gazePanel,
  springs() {
    const name = i => state.doc.json.nodes[i].name ?? `node_${i}`, show = () => { viewer.setSprings(compose(state).json); showSprings(); status(); }, swinging = viewer.swing && !viewer.swing.end;
    const slider = (g, k, t, max, hint, min = 0) => { const out = h('output', {}, g[k].toFixed(2)); return h('div', { className: 'slide' }, h('span', {}, t), h('input', { type: 'range', min, max, step: 0.01, value: g[k], 'aria-label': `${g.label}の${t}`, title: hint, oninput: e => { setParam(g, k, +e.target.value); out.textContent = g[k].toFixed(2); }, onchange: show }), out); };
    return [h('div', { className: 'head' }, h('h2', {}, '揺れもの'), h('button', { className: 'quiet', onclick: () => { state.springs = autoSprings(state.doc, state.map); state.colliders = autoColliders(bakedDoc(state), state.map, state.springs); show(); renderPanel(); } }, '自動でやり直す')),
      h('p', { className: 'sub' }, state.springs.length ? '揺らすノードはプレビューにオレンジで表示します。値を変えながら動きを確認できます。' : '揺らせるノードが見つかりませんでした。ボーンに割り当てていないジョイントに、髪や服のウェイトが必要です。'),
      state.springs.length > 0 && h('button', { 'aria-pressed': String(!!swinging), onclick: () => { if (swinging) viewer.stopSwing(); else { viewer.setSprings(compose(state).json); viewer.startSwing(); } renderPanel(); } }, swinging ? '止める' : '左右に回して揺らす'),
      state.springs.map(g => h('section', { className: 'card' }, toggle(`${g.label}（${g.chains.length} 本）`, g.on, v => { g.on = v; show(); renderPanel(); }),
        g.on && [slider(g, 'stiffness', 'かたさ', 4, '大きいほど元の形に戻ろうとします'), slider(g, 'gravityPower', '重力', 2, '大きいほど下に垂れます'), slider(g, 'dragForce', '減速', 1, '大きいほど早く揺れが収まります'),
          g.hits.length > 0 && toggle(`体に当てる（${state.colliders.filter(p => g.hits.includes(p.part)).map(p => p.label).join('・')}）`, g.collide, v => { g.collide = v; show(); renderPanel(); }), g.hits.length > 0 && g.collide && slider(g, 'hitRadius', '厚み', 0.1, '揺れもの側の当たり判定の半径（m）です'),
          h('details', {}, h('summary', {}, '揺らすノードを選ぶ'), g.chains.map(c => toggle(`${name(c.nodes[0])}（${c.nodes.length - c.end} 節）`, c.on, v => { c.on = v; show(); })))])),
      state.springs.some(g => g.hits.length) && state.colliders.length > 0 && h('section', { className: 'card' }, h('h3', {}, '体の当たり判定'), toggle('形をプレビューに表示する', shapes, v => { shapes = v; showSprings(); }),
        state.colliders.map(p => [toggle(p.label, p.on, v => { p.on = v; show(); renderPanel(); }), p.on && slider(p, 'size', '太さ', 2, '自動で見積もった太さに対する倍率です', 0.3)]).flat())];
  },
  materials() {
    let raf = 0; const show = () => { raf ||= requestAnimationFrame(() => { raf = 0; viewer.setMaterials(compose(state).json); }); }; // ドラッグ中も追従させる
    const color = (l, k, t) => field(t, h('input', { type: 'color', value: toHex(l[k]), oninput: e => { l[k] = fromHex(e.target.value); show(); } }));
    const slider = (l, k, t, max, step, hint, unit = 1, min = 0) => { const v = () => l[k] * unit, text = () => String(+v().toFixed(2)), out = h('output', {}, text()); return h('div', { className: 'slide' }, h('span', {}, t), h('input', { type: 'range', min: Math.min(min, v()), max: Math.max(max, v()), step, value: v(), 'aria-label': t, title: hint, oninput: e => { l[k] = +(e.target.value / unit).toFixed(6); out.textContent = text(); show(); } }), out); };
    const share = (m, group, name) => sharesLook(state.materials, m, group).length > 0 && h('button', { 'data-share': group, 'aria-label': `この${name}をすべての素材に使う`, onclick: e => {
      const p = $('#panel'), card = e.target.closest('.card'), at = [...p.querySelectorAll('.card')].indexOf(card), top = e.target.getBoundingClientRect().top, open = [...p.querySelectorAll('details')].map(d => d.open), n = shareLook(state.materials, m, group);
      show(); renderPanel(); notice(`この${name}を、ほかの ${n} 個の素材にも使いました`);
      p.querySelectorAll('details').forEach((d, i) => { d.open = open[i]; }); const b = p.querySelectorAll('.card')[at].querySelector(`[data-share=${group}]`); p.scrollTop += b.getBoundingClientRect().top - top; b.focus({ preventScroll: true }); // 項目が増減しても、押したボタンの位置を保つ
    } }, 'すべての素材に使う');
    const outline = (l, m) => [field('輪郭線', select([['none', 'なし'], ['worldCoordinates', 'あり（長さで指定）'], ['screenCoordinates', 'あり（画面の割合で指定）']], l.outlineMode, v => { l.outlineMode = v; if (v !== 'none') l.outlineWidth ||= 0.002; show(); renderPanel(); })),
      l.outlineMode !== 'none' && [l.outlineMode === 'worldCoordinates' ? slider(l, 'outlineWidth', '太さ(mm)', 10, 0.1, '輪郭線の太さ（ミリメートル）です', 1000) : slider(l, 'outlineWidth', '太さ(%)', 1, 0.01, '画面の高さに対する太さです', 100), color(l, 'outlineColor', '輪郭線の色'), slider(l, 'outlineMix', '色なじみ', 1, 0.05, '大きいほど、輪郭線の色に素材の色と影を掛け合わせます')], share(m, 'outline', '輪郭線')];
    const rim = (l, m) => h('details', {}, h('summary', {}, 'リムライト'), color(l, 'rimColor', '縁の光の色'), slider(l, 'rimPower', '細さ', 20, 0.1, '大きいほど縁だけが光ります'), slider(l, 'rimLift', '広がり', 1, 0.01, '大きいほど内側まで光ります'), h('p', { className: 'sub' }, '色を黒にすると消えます。'), share(m, 'rim', 'リムライト'));
    const glow = (l, m, src) => h('details', {}, h('summary', {}, '発光'), picker('発光の画像', m.maps.glow, m.maps.glow.bytes || src.emissiveTexture, async b => { await decode(b); if (!l.glowColor.some(v => v > 0)) l.glowColor = [1, 1, 1]; }), color(l, 'glowColor', '発光の色'), slider(l, 'glowStrength', '強さ', 5, 0.05, '1 が標準です'), h('p', { className: 'sub' }, '色を黒にすると消えます。発光用の画像がない素材は、全体が同じ色で光ります。'), share(m, 'glow', '発光'));
    return [h('h2', {}, '素材'), state.materials.map((m, i) => { const src = state.doc.json.materials[i], has = m.bytes || src.pbrMetallicRoughness?.baseColorTexture;
      return h('section', { className: 'card' }, h('h3', {}, state.doc.json.materials[i].name ?? `material_${i}`),
        picker('テクスチャ', m, has, b => detectAlpha([m], b)), m.shading !== 'unlit' && picker('法線マップ', m.maps.normal, m.maps.normal.bytes || src.normalTexture, decode),
        field('見た目', select([['mtoon', 'トゥーン（MToon）'], ['unlit', '陰影なし（Unlit）'], ['pbr', '写実的（PBR）']], m.shading, v => { m.shading = v; refresh(); renderPanel(); })),
        m.shading === 'mtoon' && field('影の明るさ', h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: m.shade, onchange: ev => { m.shade = +ev.target.value; refresh(); } })),
        field('透明', select([['OPAQUE', '不透明'], ['MASK', '切り抜き'], ['BLEND', '半透明']], m.alphaMode, v => { m.alphaMode = v; refresh(); })), toggle('裏面も表示する', m.doubleSided, v => { m.doubleSided = v; refresh(); }),
        m.shading === 'mtoon' && [outline(m.look, m), rim(m.look, m)].flat(2), m.shading !== 'unlit' && glow(m.look, m, src)); }), !state.materials.length && h('p', {}, 'マテリアルがありません。')];
  },
  meta() {
    const m = state.meta, set = k => e => { m[k] = e.target.value; status(); }, input = (k, t, hint, req) => field(t + (req ? '（必須）' : ''), h('input', { value: m[k], oninput: set(k) }), hint), pick = (k, t, o) => field(t, select(o, m[k], v => { m[k] = v; }));
    const t = state.thumbnail, old = state.doc.json.images?.[m.thumbnailImage], v = old && state.doc.json.bufferViews[old.bufferView], bytes = t.bytes ?? (v && state.doc.bin.slice(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength));
    const url = bytes ? URL.createObjectURL(new Blob([bytes], { type: imageMime(bytes) ?? '' })) : old?.uri, size = h('small', {}), done = () => { if (bytes) URL.revokeObjectURL(url); };
    const thumbnail = [h('h2', {}, 'サムネイル'), url && h('div', { className: 'thumb' }, h('img', { src: url, alt: 'サムネイル', onload: e => { const { naturalWidth: a, naturalHeight: b } = e.target; size.textContent = `${a} × ${b}${a === b ? '' : '（正方形の画像をおすすめします）'}`; done(); }, onerror: () => { size.textContent = 'この画像は表示できません'; done(); } }), size),
      picker('画像', t, !!url, async b => { await decode(b); t.captured = false; }), h('p', { className: 'sub' }, '撮影すると、今のプレビューの中央を正方形に切り取ります。「顔」で寄せてから撮ると便利です。'),
      h('div', { className: 'actions' }, h('button', { onclick: async () => { try { const b = await viewer.capture(1024, getComputedStyle($('.stage')).backgroundColor); Object.assign(t, { file: CAPTURED, bytes: b, captured: true }); status(); renderPanel(); } catch (e) { fail(e); } } }, 'プレビューから撮影'), (url || t.file) && h('button', { onclick: () => { delete m.thumbnailImage; state.thumbnail = { file: '', bytes: null }; status(); renderPanel(); } }, '外す'))];
    return [...thumbnail.filter(Boolean), h('h2', {}, '作品の情報'), input('name', 'アバター名', '', true), input('authors', '作者', '複数いる場合は「、」で区切ります。', true), input('version', 'モデルのバージョン'), input('copyrightInformation', '著作権表示'), input('contactInformation', '連絡先'), input('references', '参照元のURL'), input('thirdPartyLicenses', '第三者ライセンス'),
      h('h2', {}, '利用条件'), h('p', { className: 'sub' }, '初期値は最も厳しい設定です。元モデルの規約に合わせて変更してください。'),
      pick('avatarPermission', 'アバターとして使える人', [['onlyAuthor', '作者のみ'], ['onlySeparatelyLicensedPerson', '別途許可された人'], ['everyone', '全員']]), pick('commercialUsage', '商用利用', [['personalNonProfit', '個人の非営利のみ'], ['personalProfit', '個人の営利まで'], ['corporation', '法人も可']]), pick('creditNotation', 'クレジット表記', [['required', '必要'], ['unnecessary', '不要']]), pick('modification', '改変', [['prohibited', '禁止'], ['allowModification', '許可（改変物の再配布は禁止）'], ['allowModificationRedistribution', '許可（改変物の再配布も可）']]),
      [['allowRedistribution', '再配布を許可'], ['allowExcessivelyViolentUsage', '過度な暴力表現を許可'], ['allowExcessivelySexualUsage', '過度な性的表現を許可'], ['allowPoliticalOrReligiousUsage', '政治・宗教目的の利用を許可'], ['allowAntisocialOrHateUsage', '反社会的・憎悪表現を許可']].map(([k, t]) => toggle(t, m[k], v => { m[k] = v; })), input('otherLicenseUrl', 'その他ライセンスのURL')];
  },
};
function renderPanel(start) {
  if (!state) return; const p = $('#panel'), y = p.scrollTop, same = p.dataset.tab === tab; p.dataset.tab = tab;
  const select = (b, on) => { b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }, group = document.querySelector(`[role=tab][data-tab=${tab}]`).parentElement.dataset.in; lastTab[group] = tab;
  document.querySelectorAll('[role=tab][data-tab]').forEach(b => select(b, b.dataset.tab === tab)); document.querySelectorAll('[data-group]').forEach(b => select(b, b.dataset.group === group)); document.querySelectorAll('[data-in]').forEach(t => { t.hidden = t.dataset.in !== group; });
  if (tab !== 'expressions') { active = null; if (tab !== 'gaze') viewer.setWeights([]); } if (tab !== 'gaze') { gazeView = null; if (gaze.follow || looking()) { gaze = { yaw: 0, pitch: 0, follow: false }; applyPose(); } } if (tab !== 'humanoid') { viewer.highlight = -1; viewer.highlightTail = undefined; if (muscles.size) { muscles.clear(); applyPose(); } } if (tab !== 'springs') viewer.stopSwing(); else if (!same) viewer.setSprings(compose(state).json); // ほかのタブでの変更を反映する
  showSkeleton();
  p.replaceChildren(...panels[tab](start).flat(3).filter(Boolean)); p.scrollTop = same ? y : 0; if (tab === 'gaze') showGaze(); else showGuide(); status();
}
const refit = () => { state.colliders = autoColliders(bakedDoc(state), state.map, state.springs, state.colliders); }; // 割り当てが変わったら、当たり判定を付け直す
function showSkeleton() { viewer.skeleton = $('#skeleton').checked || tab === 'humanoid' || tab === 'nodes' || (tab === 'springs' && !(viewer.swing && !viewer.swing.end)); showSprings(); } // 揺らしている間は、見た目を確認できるようにノードの線を隠す
function showSprings() { viewer.shapes = tab === 'springs' && shapes; viewer.springNodes = new Set(tab === 'springs' ? activeChains(state.springs).flatMap(c => c.nodes) : []); viewer.draw(); }
function applyPose() { const a = armDown * Math.PI / 360, m = new Map(), used = new Set([...muscles.keys()].map(k => k.split('.')[0])); if (state) for (const b of used) if (state.map[b] !== undefined) m.set(state.map[b], muscleRotation(b, muscles));
  for (const [k, s] of [['leftUpperArm', -1], ['rightUpperArm', 1]]) { const i = state?.map[k]; if (i !== undefined && a) m.set(i, M.qmul([0, 0, s * Math.sin(a), Math.cos(a)], m.get(i) ?? [0, 0, 0, 1])); }
  if (state && looking() && state.lookAt.type === 'bone') for (const [k, a] of Object.entries(eyeAngles(lookNow(), gaze.yaw, gaze.pitch))) if (state.map[k] !== undefined) m.set(state.map[k], eyeQuat(a));
  viewer?.setRotations(m); }

// ---- 操作の登録
for (const i of document.querySelectorAll('input[data-open]')) i.addEventListener('change', e => { receive([...e.target.files]); e.target.value = ''; });
document.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drag'); }); document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drag'); });
document.addEventListener('drop', async e => { e.preventDefault(); document.body.classList.remove('drag'); try { receive(await fromDrop(e.dataTransfer)); } catch (x) { fail(x); } });
for (const row of document.querySelectorAll('[role=tablist]')) { const tabs = [...row.children]; tabs.forEach((b, i) => { b.addEventListener('click', () => { tab = b.dataset.tab ?? lastTab[b.dataset.group]; renderPanel(); }); b.addEventListener('keydown', e => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { const n = tabs[(i + d + tabs.length) % tabs.length]; n.focus(); n.click(); } }); }); }
$('#skeleton').addEventListener('change', () => { if (state) showSkeleton(); }); // パネルを作り直すと、動かしたモーフが初期値に戻る
$('#arms').addEventListener('input', e => { armDown = +e.target.value; applyPose(); });
$('#view').addEventListener('pointermove', follow); $('#front').addEventListener('click', () => viewer.turn(0)); $('#side').addEventListener('click', () => viewer.turn(Math.PI / 2)); $('#fit').addEventListener('click', () => viewer.frame()); $('#face').addEventListener('click', () => { const w = viewer.world[state.map.head]; if (w) viewer.frame([w[12], w[13] + 0.08, w[14]]); });
$('#export').addEventListener('click', exportVrm);
