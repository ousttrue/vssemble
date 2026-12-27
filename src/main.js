import { getLang, msg, recall, retell, setLang, tr } from './i18n.js';
import { openModel, attachTexture } from './project.js';
import { toImage } from './tga.js';
import { check, buildVrm, compose, imageMime } from './vrm.js';
import { BONES, autoMap, boneDef } from './humanoid.js';
import { PRESETS, isFilled, listMorphs, morphBinds, newExpression, autoExpressions } from './expressions.js';
import { autoSprings, activeChains, setParam, springLabel } from './springs.js';
import { autoColliders } from './colliders.js';
import { saveSettings, parseSettings, applySettings, settingsName, isSettings, pickSettings, CAPTURED } from './settings.js';
import { toHex, fromHex, shareLook, sharesLook, slots } from './mtoon.js';
import { COLOR_TYPES, colorOf, hasTexture, materialEffects, transformOf, usableTypes } from './material-binds.js';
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
import { loadLocal, saveLocal, saveLocalVrm } from './local.js';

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
const isModel = n => /\.(fbx|glb|vrm)$/i.test(n), isImage = n => /\.(png|jpe?g|tga)$/i.test(n);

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
    else if (configs.length && state) { applySettings(state, parseSettings(await configs[0].text())); await linkTextures(); await refresh(true); renderPanel(); notice(msg`${configs[0].name} を適用しました`); }
    else if (images.length && state) { if (!await linkTextures()) notice(msg('モデルが参照するファイル名と一致する画像がありません。「素材」タブで個別に指定できます。')); await refresh(); renderPanel(); }
    else notice(images.length || configs.length ? msg('先にFBXかGLBを読み込んでください。') : msg('FBX、GLB、PNG、JPEG、TGAのいずれかを選んでください。'));
  } catch (e) { fail(e); }
}
function choose(models) {
  const d = $('#chooser'); d.replaceChildren(h('h2', {}, tr('読み込むモデルを選択')), h('div', { className: 'choices' }, models.map(f => h('button', { onclick: () => { d.close(); open(f).catch(fail); } }, h('span', {}, f.name), h('small', {}, `${(f.size / 1024).toFixed(0)} KB`)))), h('button', { className: 'quiet', onclick: () => d.close() }, tr('キャンセル'))); d.showModal();
}
async function open(f) {
  document.body.classList.add('busy');
  try {
    const next = await openModel(f.name, await f.arrayBuffer()), config = settings[pickSettings(settings.map(pathOf), pathOf(f))];
    if (config) try { applySettings(next, parseSettings(await config.text())); next.settings = config.name; } catch (e) { next.warnings.push(msg`${config.name}: ${recall(e.message)}`); }
    else if (settings.length) next.warnings.push(msg`差分ファイルの名前か場所がモデルと合わないため、使いませんでした（同じフォルダの ${settingsName(f.name)} か vssemble.json を使います）`);
    next.lookAt.initial = next.lookAt.offset; state = next; gaze = { yaw: 0, pitch: 0, follow: false }; armDown = 0; active = null; tab = 'humanoid'; lastTab = { ...FIRST }; muscles.clear(); opened.clear();
    viewer ??= new Viewer($('#view')); viewer.weights = []; viewer.effects = []; viewer.rotations = new Map(); viewer.swing = null; $('#arms').value = 0;
    await linkTextures(); document.body.classList.add('loaded'); await refresh(true); renderPanel();
    if (LOCAL && f.local) { next.local = { ...f.local, base: next.settings === f.local.name ? f.local.base : '' }; next.saved = diffText(next); if (tab === 'basic') renderPanel(); } // 読めなかった差分ファイルは base を空にして、上書きを防ぐ
  } finally { document.body.classList.remove('busy'); }
}
const converted = new WeakMap(), readImage = f => { if (!converted.has(f)) converted.set(f, f.arrayBuffer().then(b => toImage(new Uint8Array(b)))); return converted.get(f); }; // TGA の変換は重いので、ファイルごとに一度だけ行う
async function linkTextures() { let n = 0; // 差分ファイルで指定された画像がなければ、モデルに埋め込まれた画像に戻す
  for (const m of [...state.materials.flatMap(slots), state.thumbnail]) { const f = m.file && !m.bytes && files.get(m.file.toLowerCase().normalize('NFC')); if (f) { const b = await readImage(f); if (!b) continue; n += attachTexture(state, m.file, b); const mats = state.materials.filter(x => x.bytes === b && !x.alphaFixed); if (mats.length) await detectAlpha(mats, b); } }
  for (const m of state.materials.flatMap(slots)) { if (!m.bytes && m.embedded) Object.assign(m, m.embedded); delete m.embedded; }
  for (const t of state.sources?.flat() ?? []) { const f = !t.bytes && files.get(t.file.toLowerCase().normalize('NFC')); if (f) t.bytes = await readImage(f); } // 「モデル詳細」に出す元の画像
  return n; }
async function detectAlpha(mats, bytes) {
  const im = await createImageBitmap(new Blob([bytes], { type: imageMime(bytes) }), { premultiplyAlpha: 'none' }), s = Math.min(1, 1024 / Math.max(im.width, im.height)), c = new OffscreenCanvas(Math.max(1, im.width * s | 0), Math.max(1, im.height * s | 0)), x = c.getContext('2d'); x.imageSmoothingEnabled = false; x.drawImage(im, 0, 0, c.width, c.height); im.close();
  const d = x.getImageData(0, 0, c.width, c.height).data; let clear = 0, mid = 0; for (let i = 3; i < d.length; i += 4) { if (d[i] < 8) clear++; else if (d[i] < 247) mid++; }
  for (const m of mats) m.alphaMode = !clear && !mid ? 'OPAQUE' : mid > clear * 0.5 ? 'BLEND' : 'MASK';
}
async function refresh(frame) { if (!state) return; viewer.humanNodes = new Set(Object.values(state.map)); await viewer.load(compose(state), frame); applyPose(); showGuide(); status(); }
const notice = t => { $('#notice').textContent = t; $('#notice').hidden = !t; };
const fail = e => { console.error(e); notice(e.message || msg('読み込みに失敗しました')); };

// ---- 検査と書き出し
function status() {
  if (!state) return; const { errors, warnings } = check(state), all = [...errors.map(t => ['error', t]), ...[...state.warnings.map(t => retell(t)), ...warnings].map(t => ['warn', t])];
  $('#issues').replaceChildren(...all.map(([k, t]) => h('li', { className: k }, h('b', {}, k === 'error' ? tr('要修正') : tr('確認')), ' ', t))); $('#issues').hidden = !all.length;
  $('#export').title = isVrm() ? '' : tr`差分ファイル（${settingsName(state.name)}）も一緒に保存します`; $('#export').disabled = errors.length > 0; $('#ready').textContent = errors.length ? tr`書き出すには ${errors.length} 件の修正が必要です` : tr('VRM 1.0として書き出せます');
  for (const [k, re] of [['springs', /^揺れもの/], ['humanoid', /^(?!揺れもの).*(ボーン|スキン|左|右|胸|向い)/], ['meta', /入力|URL/]]) document.querySelector(`[data-tab=${k}]`)?.classList.toggle('bad', errors.some(e => re.test(retell(e, 'ja'))));
  $('[data-group=setup]').classList.toggle('bad', errors.length > 0); // 「モデル詳細」を見ていても気付けるようにする
}
function download(blob, name) { const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); return a; }
const isVrm = () => state.info.format.startsWith('VRM');
const LOCAL = import.meta.env.DEV && !!$('meta[name=vssemble-local]'); // ローカル作業モード（npm run local）。公開用のビルドでは常に false
const diffText = s => JSON.stringify(saveSettings(s), null, 2);
let saving = Promise.resolve();
function writeDiff() { // 差分ファイルを保存し、名前を返す。ローカル作業モードでは、決まったパスに上書きする
  const s = state; if (!LOCAL || !s.local) return download(new Blob([diffText(s)], { type: 'application/json' }), settingsName(s.name)).download;
  const run = saving.then(async () => { const text = diffText(s); await saveLocal(s.local, text); s.saved = text; s.settings = s.local.name; return s.local.name; }); saving = run.catch(() => {}); return run; // 続けて保存しても、順に書く
}
async function saveDiff() { try { const name = await writeDiff(); notice(''); if (tab === 'basic') renderPanel(); $('#ready').textContent = tr`${name} を保存しました`; } catch (e) { fail(e); } }
async function exportVrm() { // VRM を読み込んだときは、VRM 自身が設定を持つので差分ファイルは付けない
  try {
    const s = state, blob = new Blob([buildVrm(s)], { type: 'model/gltf-binary' }), text = LOCAL && s.local && diffText(s); let name, diff = '';
    if (LOCAL && s.local) { if (!isVrm()) diff = await writeDiff(); await saveLocalVrm(s.local, blob); name = s.local.vrm; s.saved = text; if (tab === 'basic') renderPanel(); } // 差分ファイルを上書きできなければ、VRM も書かない
    else { name = download(blob, (s.meta.name.trim().replace(/[\\/:*?"<>|]/g, '_') || 'avatar') + '.vrm').download; if (!isVrm()) diff = await writeDiff(); }
    notice(''); $('#ready').textContent = tr`${name}（${(blob.size / 1048576).toFixed(2)} MB）${diff ? tr`と ${diff} ` : ''}を書き出しました`;
  } catch (e) { fail(e); }
}

// ---- パネル
// slot は画像の枠、has は画像があるか、use は読めることを確かめて使う処理
const picker = (label, slot, has, use) => h('div', { className: 'field' }, h('span', {}, label), h('span', { className: !has && (slot.file || slot.maps) ? 'missing' : '' }, slot.file ? `${slot.captured ? tr(CAPTURED) : slot.file}${slot.bytes ? '' : tr('（未読み込み）')}` : has ? tr('モデルに内蔵') : tr('なし')), h('label', { className: 'button' }, tr('画像を選ぶ'), h('input', { type: 'file', accept: '.png,.jpg,.jpeg,.tga', 'aria-label': tr`${label}の画像を選ぶ`, onchange: async ev => {
  const f = ev.target.files[0]; if (!f) return; const b = await readImage(f); if (!b) return notice(msg('PNG、JPEG、TGAのいずれかを選んでください。')); try { await use(b); slot.bytes = b; slot.file = f.name; notice(''); await refresh(); renderPanel(); } catch { notice(msg('この画像は読み込めませんでした。')); } } })));
const decode = async b => (await createImageBitmap(new Blob([b], { type: imageMime(b) }))).close();
const field = (label, control, hint) => h('label', { className: 'field' }, h('span', {}, label), control, hint && h('small', {}, hint));
const select = (opts, val, on) => { const s = h('select', { onchange: e => on(e.target.value) }, opts.map(([v, t]) => h('option', { value: v }, t))); s.value = val; return s; };
const toggle = (label, val, on) => h('label', { className: 'check' }, h('input', { type: 'checkbox', checked: val, onchange: e => on(e.target.checked) }), h('span', {}, label));
const presetLabel = k => { const p = PRESETS.find(p => p[0] === k); return p ? tr(p[1]) : k; }, partLabel = p => p.imported ? retell(p.label) : tr(p.label); // 読み込んだ VRM の名前は訳さない
function preview(name) { active = name; showFace(); }
const lookNow = () => lookAtOf(state.doc.json, state.map, state.lookAt), looking = () => gaze.yaw || gaze.pitch;
function showFace() {
  const on = state.expressions[active] ? { [active]: 1 } : looking() && state.lookAt.type === 'expression' ? lookWeights(lookNow(), gaze.yaw, gaze.pitch) : {};
  viewer.setWeights(lookBinds(state.expressions, on), materialEffects(state.expressions, on));
}
function gazeText() {
  const { map, expressions } = state, bone = state.lookAt.type === 'bone';
  if (bone && (map.leftEye === undefined || map.rightEye === undefined)) return tr('「ヒューマノイド」タブで左右の目を割り当てると動きます。');
  if (!bone && !LOOKS.some(k => isFilled(expressions[k]))) return tr('「表情」タブの「視線」にモーフか素材を割り当てると動きます。');
  if (!looking()) return tr('正面を見ています。');
  const look = lookNow(), dir = (v, a, b) => `${!v ? '' : v > 0 ? a + ' ' : b + ' '}${Math.abs(v).toFixed(1)}°`, name = presetLabel;
  if (bone) { const a = eyeAngles(look, gaze.yaw, gaze.pitch); return [[tr('左目'), a.leftEye], [tr('右目'), a.rightEye]].map(([t, x]) => tr`${t}：左右 ${dir(x.yaw, tr('左'), tr('右'))}、上下 ${dir(x.pitch, tr('下'), tr('上'))}`).join(' / '); }
  return Object.entries(lookWeights(look, gaze.yaw, gaze.pitch)).map(([k, w]) => `${name(k)} ${w.toFixed(2)}${isFilled(expressions[k]) ? '' : tr('（割り当てなし）')}`).join(' / ');
}
function gazePanel() {
  const { json } = state.doc, { map, lookAt } = state, eyes = map.leftEye !== undefined && map.rightEye !== undefined;
  const axis = (t, k) => { const v = () => toModel(json, map, lookNow().offsetFromHeadBone)[k] * 100, max = Math.max(20, Math.ceil(Math.abs(v()))), o = h('output', {}), i = h('input', { type: 'range', min: -max, max, step: 0.1, 'aria-label': tr`基準位置の${t}`, oninput: () => { const p = toModel(json, map, lookNow().offsetFromHeadBone); p[k] = +i.value / 100; moveOrigin(toHead(json, map, p)); } }); return { el: h('label', { className: 'slide' }, h('span', {}, t), i, o), show: () => { const x = v(); i.value = x; o.textContent = (Math.round(x * 10) / 10 || 0).toFixed(1); } }; };
  const axes = [axis(tr('左右'), 0), axis(tr('上下'), 1), axis(tr('前後'), 2)];
  const reset = h('button', { title: tr('モデルを読み込んだときの位置に戻します'), onclick: () => moveOrigin(lookAt.initial) }, tr('初期位置に戻す'));
  const origin = map.head === undefined ? [h('h2', {}, tr('視線の基準位置')), h('p', {}, tr('「ヒューマノイド」タブで頭を割り当てると設定できます。'))] : [h('h2', {}, tr('視線の基準位置')), h('p', { className: 'sub' }, tr('見る相手への方向を測る起点です。ふつうは両目の中点に置きます。プレビューの十字で確認できます。')), axes.map(a => a.el), h('p', { className: 'sub' }, tr('頭のボーンからの距離（cm）です。+ がモデルの左、上、前です。動かしても見る相手の位置（オレンジの線の先）は変わらないので、Yaw / Pitch と目の向きの変化を確かめられます。')),
    h('div', { className: 'actions' }, h('button', { onclick: () => moveOrigin(lookAt.raw?.offset || lookAt.initial ? autoOffset(json, map) : undefined) }, eyes ? tr('両目の中点に合わせる') : tr('頭の 6 cm 上に合わせる')), reset)];
  const row = (t, k, a, b) => { const out = h('output', {}), i = h('input', { type: 'range', step: 0.1, 'aria-label': t, oninput: () => { gaze[k] = +i.value; gaze.follow = false; gaze.target = null; showGaze(); } }); return { el: h('label', { className: 'slide' }, h('span', {}, t), i, out), show: () => { const look = lookNow(), max = Math.max(1, look[a].inputMaxValue ?? 90, look[b].inputMaxValue ?? 90), v = Math.round(gaze[k] * 10) / 10 || 0; i.min = -max; i.max = max; i.value = v; out.textContent = `${v}°`; } }; };
  const rows = [row('Yaw', 'yaw', 'rangeMapHorizontalInner', 'rangeMapHorizontalOuter'), row('Pitch', 'pitch', 'rangeMapVerticalDown', 'rangeMapVerticalUp')], follow = toggle(tr('カーソルを目で追う'), gaze.follow, v => { gaze.follow = v; }), text = h('p', { className: 'sub' });
  gazeView = () => { [...rows, ...axes].forEach(r => r.show()); reset.disabled = lookAt.offset === lookAt.initial; follow.firstChild.checked = gaze.follow; text.textContent = gazeText(); }; gazeView();
  return [origin, h('h2', {}, tr('視線の動かし方')), field(tr('方式'), select([['bone', tr('目のボーンを回す')], ['expression', tr('視線の表情を使う')]], lookAt.type, v => { lookAt.type = v; showGaze(); renderPanel(); })),
    [['horizontalInput', tr('左右が最大になる Yaw'), 1, 180], ['horizontal', tr('左右の最大角度'), 0, 90], ['verticalInput', tr('上下が最大になる Pitch'), 1, 90], ['vertical', tr('上下の最大角度'), 0, 90]].filter(([k]) => lookAt.type === 'bone' || k.endsWith('Input')).map(([k, t, min, max]) => field(t, h('input', { type: 'number', min, max, value: lookAt[k], onchange: ev => { const v = ev.target.valueAsNumber; if (Number.isFinite(v)) lookAt[k] = Math.max(min, Math.min(max, v)); ev.target.value = lookAt[k]; const g = { horizontalInput: 'yaw', verticalInput: 'pitch' }[k]; if (g && !gaze.follow && Math.abs(gaze[g]) > lookAt[k]) { gaze[g] = Math.sign(gaze[g]) * lookAt[k]; gaze.target = null; } showGaze(); } }))),
    h('p', { className: 'sub' }, lookAt.type === 'bone' ? tr('Yaw / Pitch がこの値になると、目が最大角度まで回ります。小さくすると、少しの視線でもよく動きます。') : tr('Yaw / Pitch がこの値になると、視線の表情が最大になります。小さくすると、少しの視線でもよく動きます。')),
    h('h2', {}, tr('動きを確認')), toggle(tr('方向の線を表示'), guides, v => { guides = v; showGaze(); }), h('ul', { className: 'legend' }, h('li', { className: 'input' }, tr('実線：入力した Yaw / Pitch の方向')), lookAt.type === 'bone' && h('li', { className: 'actual' }, tr('点線：左右の目が実際に向く方向'))), follow, rows.map(r => r.el), text, h('button', { onclick: () => { gaze = { yaw: 0, pitch: 0, follow: false }; showGaze(); } }, tr('正面に戻す')), h('p', { className: 'sub' }, tr('VRM に入力する、見る相手の方向です。Yaw は + がモデルの左、Pitch は + が下です。スライダーの端で、目の動きが最大になります。書き出しには影響しません。'))];
}
let gazeView = null, guides = true, morphValues = new Map();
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
    return [h('h2', {}, tr('読み込んだモデル')), h('dl', {}, row(tr('ファイル'), state.name), row(tr('形式'), state.info.format), row(tr('頂点 / 三角形'), `${n(v)} / ${n(t)}`), row(tr('割り当て済みボーン'), tr`${Object.keys(state.map).length} 本`), row(tr('モーフ'), tr`${listMorphs(j).length} 個`), p.headY !== null && row(tr('頭ボーンの高さ'), `${p.headY.toFixed(2)} m`))];
  },
  basic() {
    return [h('h2', {}, tr('差分ファイル')), isVrm() ? h('p', { className: 'sub' }, tr('VRM は設定を自身の中に持っているので、差分ファイルは使いません。編集した内容は「VRMを書き出す」で残せます。')) : [h('p', {}, state.settings ? tr`${state.settings} を適用しています。` : tr('「VRMセットアップ」の内容を、元のモデルとは別に記録するファイルです。次に同じモデルを読み込むときに使えます。')), h('button', { onclick: saveDiff }, tr('差分を保存')), LOCAL && state.local ? h('p', { className: 'sub' }, tr`${state.local.path} に上書きします。Ctrl+S（Mac は ⌘S）でも保存できます。「VRMを書き出す」では、${state.local.vrm} も上書きします。`) : [h('p', { className: 'sub' }, tr('「VRMを書き出す」でも、VRM と一緒に保存します。ブラウザが複数ファイルのダウンロードの許可を求めたら、許可してください。')), h('p', { className: 'sub' }, tr`${settingsName(state.name)} をモデルと同じフォルダに置き、「フォルダを開く」で読み込むと自動で適用します。なければ vssemble.json を使います。`)]]];
  },
  nodes() { // 元の glTF のノードの木。選ぶとプレビューで強調する
    const nodes = listNodes(state.doc, state.map), n = v => v.toLocaleString(), row = (a, b) => [h('dt', {}, a), h('dd', {}, b)]; let open = null;
    const close = () => { open?.button.setAttribute('aria-pressed', 'false'); open?.info.remove(); open = null; viewer.highlight = -1; };
    const rows = nodes.map(x => { const button = h('button', { className: x.vertices ? '' : 'unused', 'aria-pressed': 'false', onclick: () => {
      const same = open?.button === button; close(); if (!same) { const info = h('dl', {}, row(tr('親'), x.parent || tr('なし')), row(tr('位置（m）'), x.position.map(v => (Math.round(v * 1000) / 1000 || 0).toFixed(3)).join(', ')), x.bone && row(tr('ボーン'), tr(x.bone)), row(tr('ジョイント'), x.joint ? tr`${n(x.vertices)} 頂点にウェイト` : tr('ではない')), x.meshes.length > 0 && row(tr('影響するメッシュ'), x.meshes.join(tr('、')))); el.append(info); button.setAttribute('aria-pressed', 'true'); open = { button, info }; viewer.highlight = x.node; } viewer.draw(); } }, h('span', {}, x.name), x.bone && h('i', {}, tr(x.bone)), h('small', {}, x.mesh ? tr('メッシュ') : x.joint ? n(x.vertices) : '–'));
      button.style.paddingLeft = `${8 + Math.min(x.depth, 16) * 10}px`; const el = h('li', {}, button); return { x, el, button }; });
    const none = h('p', { hidden: true }, tr('一致するノードがありません。')), norm = s => s.normalize('NFKC').toLowerCase();
    const filter = h('input', { type: 'search', placeholder: tr('名前で絞り込む'), 'aria-label': tr('ノードを名前で絞り込む'), oninput: () => { const q = norm(filter.value.trim()); for (const r of rows) r.el.hidden = !norm(`${r.x.name}\n${tr(r.x.bone)}`).includes(q); none.hidden = rows.some(r => !r.el.hidden); if (open?.button.parentElement.hidden) { close(); viewer.draw(); } } });
    return [h('h2', {}, tr`ノード（${n(nodes.length)} 個）`), h('p', { className: 'sub' }, tr`選ぶと、プレビューで赤く表示します。緑の文字は、割り当て済みのボーンです。右の数字は、ジョイント（${n(nodes.filter(x => x.joint).length)} 個）のウェイトがある頂点の数です。`), filter, none, h('ul', { className: 'tree' }, rows.map(r => r.el))];
  },
  morphs(start) { // start は、固定を取り消したときに戻すスライダーの値。 モーフを1つずつ動かす。固定しなければプレビュー専用で、タブを離れると初期値に戻る
    const morphs = listMorphs(state.doc.json).map(m => state.baked.length ? { ...m, initial: 0 } : m); if (!morphs.length) return [h('h2', {}, tr('モーフ')), h('p', {}, tr('このモデルにはモーフがありません。'))];
    const values = morphValues = new Map(); let raf = 0; const show = () => { raf ||= requestAnimationFrame(() => { raf = 0; if (tab === 'morphs') viewer.setWeights(morphBinds(values)); }); };
    const fix = h('button', { onclick: () => { bakeMorphs(state, values); rebuild(); } }, tr('今の形を固定（bake）')), rebuild = async start => { viewer.weights = []; refit(); await refresh(); renderPanel(start); };
    const rows = morphs.map(m => { const from = start?.get(`${m.node}:${m.index}`) ?? m.initial, out = h('output', {}), input = h('input', { type: 'range', min: Math.min(0, m.initial, from), max: Math.max(1, m.initial, from), step: 0.01, 'aria-label': tr`${m.name}（${m.mesh}）`, oninput: () => set(+input.value) });
      const set = v => { values.set(m, v); input.value = v; out.textContent = v.toFixed(2); fix.disabled = ![...values].some(([k, x]) => x || k.initial); show(); }; set(from); return { m, set, el: h('label', { className: 'slide morph' }, h('span', {}, m.name), input, out) }; });
    const groups = [...new Set(morphs.map(m => m.node))].map(node => { const own = rows.filter(r => r.m.node === node); return { own, el: h('details', { open: true }, h('summary', {}, tr`${own[0].m.mesh || `node_${node}`}（${own.length} 個）`), own.map(r => r.el)) }; });
    const none = h('p', { hidden: true }, tr('一致するモーフがありません。')), norm = s => s.normalize('NFKC').toLowerCase();
    const filter = h('input', { type: 'search', placeholder: tr('名前で絞り込む'), 'aria-label': tr('モーフを名前で絞り込む'), oninput: () => { const q = norm(filter.value.trim()); for (const r of rows) r.el.hidden = !norm(r.m.name).includes(q); for (const g of groups) g.el.hidden = g.own.every(r => r.el.hidden); none.hidden = groups.some(g => !g.el.hidden); } });
    return [h('div', { className: 'head' }, h('h2', {}, tr`モーフ（${morphs.length} 個）`), h('button', { className: 'quiet', onclick: () => rows.forEach(r => r.set(r.m.initial)) }, tr('すべて初期値に戻す'))), h('p', { className: 'sub' }, tr('モーフを1つずつ動かして確認できます。固定しなければ、書き出しには影響しません。')),
      h('section', { className: 'card' }, h('p', { className: 'sub' }, tr('スライダーで作った形を、すべてのスライダーが 0 のときの形にします。服の丈など、変形した状態の VRM を書き出すときに使います。')), fix,
        state.baked.length > 0 && [h('p', {}, tr('固定済み：'), state.baked.filter(b => b.weight).map(b => `${morphs.find(m => m.node === b.node && m.index === b.index).name} ${+b.weight.toFixed(2)}`).join(tr('、')) || tr('すべて 0')), h('button', { onclick: () => rebuild(unbakeMorphs(state, values)) }, tr('固定を取り消す'))]), filter, none, groups.map(g => g.el)];
  },
  source() { // 読み込んだ時点の値。編集は「VRMセットアップ」の「素材」で行う
    const list = listMaterials(state); if (!list.length) return [h('h2', {}, tr('マテリアル')), h('p', {}, tr('このモデルにはマテリアルがありません。'))];
    const row = (t, ...v) => [h('dt', {}, t), h('dd', {}, v)], num = v => String(+v.toFixed(3)), KIND = { fbx: tr('FBX の材質'), mtoon: tr('トゥーン（MToon）'), unlit: tr('陰影なし（Unlit）'), pbr: tr('写実的（PBR）') };
    const color = (t, c) => { const hex = toHex(c.map(v => Math.max(0, Math.min(1, v)))), s = h('span', { className: 'swatch' }); s.style.backgroundColor = hex; return row(t, s, hex); };
    const image = t => { const size = h('small', {}), none = s => h('div', { className: 'none' }, s), src = t.bytes ? URL.createObjectURL(new Blob([t.bytes], { type: imageMime(t.bytes) ?? '' })) : t.uri, done = () => { if (t.bytes) URL.revokeObjectURL(src); };
      return h('li', {}, src ? h('img', { alt: tr`${tr(t.label)}の画像`, onload: e => { size.textContent = `${e.target.naturalWidth} × ${e.target.naturalHeight}`; done(); }, onerror: e => { e.target.replaceWith(none(tr('表示できない画像'))); done(); }, src }) : none(t.unsupported ? tr('未対応の形式') : tr('未読み込み')), h('b', {}, tr(t.label)), t.file && h('span', {}, t.file), size); };
    return [h('h2', {}, tr`マテリアル（${list.length} 個）`), h('p', { className: 'sub' }, tr`読み込んだ時点の値です${state.info.vrm0 ? tr('（VRM 0.x の値は 1.0 の形に換算しています）') : ''}。変更は「VRMセットアップ」の「素材」で行います。`),
      list.map(m => { const l = m.look, fbx = m.kind === 'fbx', glows = l.glowColor.some(v => v > 0); return h('section', { className: 'card' }, h('h3', {}, m.name), h('dl', {}, row(tr('種類'), KIND[m.kind]), row(tr('使用メッシュ'), m.meshes.join(tr('、')) || tr('なし')), row(tr('三角形'), Math.round(m.triangles).toLocaleString()),
        !(fbx && m.textures.some(t => t.label === '基本色')) && color(tr('基本色'), m.color), m.shade && color(tr('影の色'), m.shade), glows && [color(tr('発光の色'), l.glowColor), l.glowStrength !== 1 && row(tr('発光の強さ'), num(l.glowStrength))],
        m.kind === 'pbr' && [row(tr('金属 / 粗さ'), `${num(m.metallic)} / ${num(m.roughness)}`)], m.kind === 'mtoon' && row(tr('輪郭線'), l.outlineMode === 'none' ? tr('なし') : l.outlineMode === 'worldCoordinates' ? `${num(l.outlineWidth * 1000)} mm` : tr`画面の ${num(l.outlineWidth * 100)}%`),
        row(tr('透明'), { OPAQUE: tr('不透明'), MASK: tr`切り抜き（しきい値 ${num(m.cutoff)}）`, BLEND: tr('半透明') }[m.alphaMode] ?? m.alphaMode), m.alpha < 1 && row(tr('不透明度'), num(m.alpha)), !fbx && row(tr('裏面'), m.doubleSided ? tr('表示する') : tr('表示しない'))),
        m.textures.length ? h('ul', { className: 'textures' }, m.textures.map(image)) : h('p', { className: 'sub' }, tr('テクスチャはありません。'))); })];
  },
  humanoid() {
    const pose = h('p', {}), showPose = () => { const max = Math.max(0, ...Object.values(inspectPose(state.doc.json, state.map).angles)); pose.textContent = tr`Tポーズからのずれは最大 ${max.toFixed(1)}° です。${max > 15 ? tr('補正をおすすめします。') : tr('そのまま使えます。')}`; };
    const nodes = state.doc.json.nodes.map((n, i) => [String(i), n.name ?? `node_${i}`]).filter(([i]) => state.doc.json.nodes[i].mesh === undefined);
    const reset = [], sliders = [], muscle = (b, m) => { const out = h('output', {}), input = h('input', { type: 'range', min: m.min ? -1 : 0, max: m.max ? 1 : 0, step: 0.01, title: tr`${m.key}（+ で${tr(m.positive)}）。ダブルクリックで 0° に戻します`, 'aria-label': tr`${tr(b.label)}の${tr(m.label)}`, onfocus: () => mark(b.name), oninput: () => set(Math.round(toDegrees(m, +input.value) * 10) / 10), ondblclick: () => set(0) });
      const show = v => { input.value = toRatio(m, v); out.textContent = `${v}°`; input.setAttribute('aria-valuetext', out.textContent); }, set = v => { if (v) muscles.set(m.key, v); else muscles.delete(m.key); show(v); applyPose(); }; show(muscles.get(m.key) ?? 0); reset.push(() => show(0));
      return h('label', { className: 'slide muscle' }, h('span', {}, tr(m.label), h('small', {}, m.name)), input, out); };
    const rows = [], mark = name => { const s = boneSpans(state.doc.json, state.map).get(name); viewer.highlight = s?.head ?? -1; viewer.highlightTail = s?.tail; viewer.draw(); };
    const showSpans = () => { const spans = boneSpans(state.doc.json, state.map), name = i => state.doc.json.nodes[i].name ?? `node_${i}`; for (const [b, el] of sliders) el.hidden = !spans.has(b.name); // 1つ変えると、ほかのボーンの tail も変わる
      for (const [b, out] of rows) { const s = spans.get(b.name); out.hidden = !s; if (s) out.textContent = s.tail === null ? tr('tail なし') : tr`→ ${s.tailBone ? tr`${tr(boneDef.get(s.tailBone).label)}（${name(s.tail)}）` : name(s.tail)}　${(s.length * 100).toFixed(1)}\u00a0cm`; } };
    const row = b => { const out = h('small', {}); rows.push([b, out]); const s = select([['', tr('（なし）')], ...nodes], String(state.map[b.name] ?? ''), v => { if (v === '') delete state.map[b.name]; else state.map[b.name] = +v; if (b.name === 'head') { delete state.lookAt.offset; delete state.lookAt.initial; } refit(); viewer.humanNodes = new Set(Object.values(state.map)); mark(b.name); showSpans(); showPose(); s.closest('.bone').classList.toggle('missing', b.required && v === ''); applyPose(); status(); }); s.addEventListener('focus', () => mark(b.name));
      const el = h('div', {}, (MUSCLES.get(b.name) ?? []).map(m => muscle(b, m))); sliders.push([b, el]);
      return [h('label', { className: 'bone' + (b.required && state.map[b.name] === undefined ? ' missing' : '') }, h('span', {}, tr(b.label), b.required && h('i', {}, tr('必須'))), s, out), el]; };
    const g = (t, f, list = BONES) => h('details', { open: opened.has(t), ontoggle: e => { if (e.target.open) opened.add(t); else opened.delete(t); } }, h('summary', {}, tr(t)), list.filter(f).map(row));
    const groups = [g('体幹と頭', b => !/^(left|right)/.test(b.name) || /Eye/.test(b.name), BONES.toReversed()), g('左半身', b => /^left/.test(b.name) && !b.finger && !/Eye/.test(b.name)), g('右半身', b => /^right/.test(b.name) && !b.finger && !/Eye/.test(b.name)), g('左手の指', b => /^left/.test(b.name) && b.finger), g('右手の指', b => /^right/.test(b.name) && b.finger)]; showSpans(); showPose(); // 体幹は、体と同じく頭を上に並べる
    return [h('h2', {}, tr('初期姿勢')), pose, h('p', { className: 'sub' }, tr('補正すると正面を+Zに向け、腕と脚をまっすぐに直します。')), h('button', { onclick: async () => { toTPose(state.doc.json, state.map); state.tpose = true; await refresh(true); renderPanel(); } }, tr('姿勢を補正')),
      h('div', { className: 'head' }, h('h2', {}, tr('動きで確認')), h('button', { className: 'quiet', onclick: () => { muscles.clear(); reset.forEach(f => f()); applyPose(); } }, tr('すべて 0° に戻す'))), h('p', { className: 'sub' }, tr('各ボーンのスライダー（マッスル）で関節を動かします。すべて 0° が T-Pose です。0° で腕が真横、脚が真下に伸び、左右に同じ値を入れて鏡像になれば、T-Pose は正しくできています。プレビュー専用で、書き出しには影響しません。')),
      h('div', { className: 'head' }, h('h2', {}, tr('ボーンの割り当て')), h('button', { className: 'quiet', onclick: () => { state.map = autoMap(state.doc.json); viewer.highlight = -1; refit(); refresh(); renderPanel(); } }, tr('自動でやり直す'))), h('p', { className: 'sub' }, tr('head になるノードを選びます。下の行は tail と長さで、tail は次のボーンの head から自動で決まります。項目を選ぶと、head から tail までがプレビューで赤く表示されます。')), groups];
  },
  expressions() {
    const morphs = listMorphs(state.doc.json), mats = compose(state).json.materials ?? []; if (!morphs.length && !mats.length) return [h('h2', {}, tr('表情')), h('p', {}, tr('このモデルにはモーフも素材もないため、表情を設定できません。'))];
    const id = m => `${m.node}:${m.index}`, multi = new Set(morphs.map(m => m.node)).size > 1, label = m => multi ? tr`${m.name}（${m.mesh}）` : m.name;
    const names = Object.keys(state.expressions), cur = active && state.expressions[active] ? active : names[0]; if (cur !== active) preview(cur);
    const e = state.expressions[cur], info = PRESETS.find(p => p[0] === cur), show = () => { showFace(); status(); };
    const chips = g => h('div', { className: 'chips' }, h('span', {}, tr(g)), h('div', {}, names.filter(n => g === '追加' ? state.expressions[n].custom : PRESETS.find(p => p[0] === n)?.[2] === g).map(n => h('button', { className: (n === cur ? 'on' : '') + (isFilled(state.expressions[n]) ? '' : ' empty'), 'aria-pressed': String(n === cur), title: n, onclick: () => { preview(n); renderPanel(); } }, presetLabel(n)))));
    const ov = (k, t) => field(t, select([['none', tr('抑制しない')], ['block', tr('止める')], ['blend', tr('弱める')]], e[k], v => { e[k] = v; show(); }));
    const lack = missingWinks(state).map(presetLabel), split = lack.length > 0 && h('section', { className: 'card' }, h('p', { className: 'sub' }, tr`まばたきの「${lack.join(tr('」「'))}」がありません。「両目」のモーフを顔の中心で左右に分けて作れます。`),
      h('button', { onclick: async () => { try { const made = splitBlink(state); notice(''); preview(made[0]); await refresh(); renderPanel(); } catch (x) { fail(x); } } }, tr('モーフの左右分割版を生成')));
    // 素材の色とテクスチャの位置。mats は編集後の素材で、足したときの初期値と、効くかどうかの判定に使う
    const matNames = mats.map((m, i) => [String(i), m.name ?? `material_${i}`]), matSelect = (b, more) => select(matNames, String(b.material), v => { b.material = +v; more?.(); show(); renderPanel(); }), labeled = (el, t) => { el.setAttribute('aria-label', t); return el; };
    const drop = (list, b, t) => h('button', { className: 'quiet', 'aria-label': t, onclick: () => { list.splice(list.indexOf(b), 1); show(); renderPanel(); } }, tr('外す')), note = t => t && h('p', { className: 'sub' }, t);
    const colorBind = b => { const hex = toHex(b.targetValue.slice(0, 3).map(v => Math.max(0, Math.min(1, v)))), m = mats[b.material], out = h('output', {}, b.targetValue[3].toFixed(2)), works = usableTypes(m).includes(b.type);
      return h('div', { className: 'change' }, h('div', { className: 'pair' }, labeled(matSelect(b), tr('素材')), labeled(select(Object.entries(COLOR_TYPES).filter(([k]) => k === b.type || usableTypes(m).includes(k)).map(([k, t]) => [k, tr(t.label)]), b.type, v => { b.type = v; b.targetValue = colorOf(m, v); show(); renderPanel(); }), tr('変える色')), drop(e.colorBinds, b, tr('色の変化を外す'))),
        field(tr('変えた後の色'), h('input', { type: 'color', value: hex, oninput: ev => { b.targetValue.splice(0, 3, ...fromHex(ev.target.value)); show(); } })),
        b.type === 'color' && h('div', { className: 'slide' }, h('span', {}, tr('不透明度')), h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: b.targetValue[3], 'aria-label': tr('不透明度'), oninput: ev => { b.targetValue[3] = +ev.target.value; out.textContent = b.targetValue[3].toFixed(2); show(); } }), out),
        note(!works ? tr('この素材の見た目の設定では、この色は使われません。') : b.type === 'color' && b.targetValue[3] < 1 && (m.alphaMode ?? 'OPAQUE') === 'OPAQUE' && tr('不透明度を効かせるには、「素材」タブでこの素材の「透明」を「半透明」にしてください。'))); };
    const uvBind = b => { const axis = (k, i, t, min, max) => { const set = v => { b[k][i] = v; show(); }, num = h('input', { type: 'number', step: 'any', value: +b[k][i].toFixed(6), 'aria-label': t, oninput: ev => { const v = ev.target.valueAsNumber; if (Number.isFinite(v) && Math.abs(v) <= 100) { range.value = v; set(v); } } }), range = h('input', { type: 'range', min, max, step: 0.005, value: b[k][i], 'aria-label': t, oninput: ev => { num.value = +ev.target.value; set(+ev.target.value); } }); return h('div', { className: 'slide uv' }, h('span', {}, t), range, num); };
      return h('div', { className: 'change' }, h('div', { className: 'pair one' }, labeled(matSelect(b), tr('素材')), drop(e.uvBinds, b, tr('テクスチャの変化を外す'))), axis('offset', 0, tr('横の位置'), -1, 1), axis('offset', 1, tr('縦の位置'), -1, 1), axis('scale', 0, tr('横の範囲'), 0, 2), axis('scale', 1, tr('縦の範囲'), 0, 2), note(!hasTexture(mats[b.material]) && tr('この素材にはテクスチャがないため、変化しません。'))); };
    const addColor = () => { const material = Math.max(0, mats.findIndex((_, i) => !e.colorBinds.some(b => b.material === i))); e.colorBinds.push({ material, type: 'color', targetValue: colorOf(mats[material], 'color') }); show(); renderPanel(); };
    const addUv = () => { const free = i => !e.uvBinds.some(b => b.material === i), at = mats.findIndex((m, i) => free(i) && hasTexture(m)), material = Math.max(0, at); e.uvBinds.push({ material, ...transformOf(mats[material]) }); show(); renderPanel(); };
    const nameInput = h('input', { placeholder: tr('新しい表情の名前'), 'aria-label': tr('新しい表情の名前') });
    return [h('div', { className: 'head' }, h('h2', {}, tr('表情')), h('button', { className: 'quiet', onclick: () => { state.expressions = autoExpressions(state.doc); preview('happy'); status(); renderPanel(); } }, tr('自動でやり直す'))),
      ['感情', '口', 'まばたき', '視線', 'その他'].map(chips), names.some(n => state.expressions[n].custom) && chips('追加'), split,
      h('form', { className: 'add', onsubmit: ev => { ev.preventDefault(); const n = nameInput.value.trim(); if (!n) return; if (state.expressions[n]) return notice(msg('同じ名前の表情があります。')); notice(''); state.expressions[n] = { ...newExpression(), custom: true }; preview(n); renderPanel(); } }, nameInput, h('button', { className: 'quiet' }, tr('追加'))),
      h('section', { className: 'card' }, h('div', { className: 'head' }, h('h3', {}, `${info ? `${info[2] === 'その他' ? '' : tr(info[2]) + tr('：')}${tr(info[1])}` : cur}`), info ? h('code', {}, cur) : h('button', { className: 'quiet', onclick: () => { delete state.expressions[cur]; preview('happy'); renderPanel(); } }, tr('この表情を削除'))),
        !isFilled(e) && h('p', { className: 'sub' }, tr('何も割り当てられていません。空のプリセットは書き出されません。')),
        e.binds.map((b, i) => { const out = h('output', {}, b.weight.toFixed(2)); return h('div', { className: 'bind' }, select(morphs.map(m => [id(m), label(m)]), id(b), v => { [b.node, b.index] = v.split(':').map(Number); show(); }), h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: b.weight, 'aria-label': tr('ウェイト'), oninput: ev => { b.weight = +ev.target.value; out.textContent = b.weight.toFixed(2); show(); } }), out, h('button', { className: 'quiet', 'aria-label': tr('モーフを外す'), onclick: () => { e.binds.splice(i, 1); show(); renderPanel(); } }, tr('外す'))); }),
        morphs.length > 0 && h('button', { onclick: () => { const m = morphs.find(m => !e.binds.some(b => id(b) === id(m))); if (m) e.binds.push({ node: m.node, index: m.index, weight: 1 }); show(); renderPanel(); } }, tr('モーフを追加')),
        mats.length > 0 && [h('h4', {}, tr('素材の色')), e.colorBinds.map(colorBind), h('button', { onclick: addColor }, tr('色の変化を追加')),
          h('h4', {}, tr('テクスチャの位置')), e.uvBinds.length > 0 && h('p', { className: 'sub' }, tr('画像のどこを貼るかを変えます。横の位置を 0.5 にすると、画像の半分だけ右の絵に切り替わります。縦は + で下の絵です。範囲は 1 でそのまま、0.5 で画像の半分を拡大して貼ります。')), e.uvBinds.map(uvBind), h('button', { onclick: addUv }, tr('テクスチャの変化を追加'))],
        h('details', {}, h('summary', {}, tr('他の動きとの重なり')), ov('overrideBlink', tr('まばたき')), ov('overrideLookAt', tr('視線')), ov('overrideMouth', tr('口の動き')), toggle(tr('オンかオフだけで切り替える'), e.isBinary, v => { e.isBinary = v; show(); }))),];
  },
  gaze: gazePanel,
  springs() {
    const name = i => state.doc.json.nodes[i].name ?? `node_${i}`, show = () => { viewer.setSprings(compose(state).json); showSprings(); status(); }, swinging = viewer.swing && !viewer.swing.end;
    const slider = (g, k, t, max, hint, min = 0) => { const out = h('output', {}, g[k].toFixed(2)); return h('div', { className: 'slide' }, h('span', {}, t), h('input', { type: 'range', min, max, step: 0.01, value: g[k], 'aria-label': tr`${g.kind ? springLabel(g) : partLabel(g)}の${t}`, title: hint, oninput: e => { setParam(g, k, +e.target.value); out.textContent = g[k].toFixed(2); }, onchange: show }), out); };
    return [h('div', { className: 'head' }, h('h2', {}, tr('揺れもの')), h('button', { className: 'quiet', onclick: () => { state.springs = autoSprings(state.doc, state.map); state.colliders = autoColliders(bakedDoc(state), state.map, state.springs); show(); renderPanel(); } }, tr('自動でやり直す'))),
      h('p', { className: 'sub' }, state.springs.length ? tr('揺らすノードはプレビューにオレンジで表示します。値を変えながら動きを確認できます。') : tr('揺らせるノードが見つかりませんでした。ボーンに割り当てていないジョイントに、髪や服のウェイトが必要です。')),
      state.springs.length > 0 && h('button', { 'aria-pressed': String(!!swinging), onclick: () => { if (swinging) viewer.stopSwing(); else { viewer.setSprings(compose(state).json); viewer.startSwing(); } renderPanel(); } }, swinging ? tr('止める') : tr('左右に回して揺らす')),
      state.springs.map(g => h('section', { className: 'card' }, toggle(tr`${springLabel(g)}（${g.chains.length} 本）`, g.on, v => { g.on = v; show(); renderPanel(); }),
        g.on && [slider(g, 'stiffness', tr('かたさ'), 4, tr('大きいほど元の形に戻ろうとします')), slider(g, 'gravityPower', tr('重力'), 2, tr('大きいほど下に垂れます')), slider(g, 'dragForce', tr('減速'), 1, tr('大きいほど早く揺れが収まります')),
          g.hits.length > 0 && toggle(tr`体に当てる（${state.colliders.filter(p => g.hits.includes(p.part)).map(partLabel).join(tr('・'))}）`, g.collide, v => { g.collide = v; show(); renderPanel(); }), g.hits.length > 0 && g.collide && slider(g, 'hitRadius', tr('厚み'), 0.1, tr('揺れもの側の当たり判定の半径（m）です')),
          h('details', {}, h('summary', {}, tr('揺らすノードを選ぶ')), g.chains.map(c => toggle(tr`${name(c.nodes[0])}（${c.nodes.length - c.end} 節）`, c.on, v => { c.on = v; show(); })))])),
      state.springs.some(g => g.hits.length) && state.colliders.length > 0 && h('section', { className: 'card' }, h('h3', {}, tr('体の当たり判定')), toggle(tr('形をプレビューに表示する'), shapes, v => { shapes = v; showSprings(); }),
        state.colliders.map(p => [toggle(partLabel(p), p.on, v => { p.on = v; show(); renderPanel(); }), p.on && slider(p, 'size', tr('太さ'), 2, tr('自動で見積もった太さに対する倍率です'), 0.3)]).flat())];
  },
  materials() {
    let raf = 0; const show = () => { raf ||= requestAnimationFrame(() => { raf = 0; viewer.setMaterials(compose(state).json); }); }; // ドラッグ中も追従させる
    const color = (l, k, t) => field(t, h('input', { type: 'color', value: toHex(l[k]), oninput: e => { l[k] = fromHex(e.target.value); show(); } }));
    const slider = (l, k, t, max, step, hint, unit = 1, min = 0) => { const v = () => l[k] * unit, text = () => String(+v().toFixed(2)), out = h('output', {}, text()); return h('div', { className: 'slide' }, h('span', {}, t), h('input', { type: 'range', min: Math.min(min, v()), max: Math.max(max, v()), step, value: v(), 'aria-label': t, title: hint, oninput: e => { l[k] = +(e.target.value / unit).toFixed(6); out.textContent = text(); show(); } }), out); };
    const share = (m, group, name) => sharesLook(state.materials, m, group).length > 0 && h('button', { 'data-share': group, 'aria-label': tr`この${name}をすべての素材に使う`, onclick: e => {
      const p = $('#panel'), card = e.target.closest('.card'), at = [...p.querySelectorAll('.card')].indexOf(card), top = e.target.getBoundingClientRect().top, open = [...p.querySelectorAll('details')].map(d => d.open), n = shareLook(state.materials, m, group);
      show(); renderPanel(); notice(msg`この${name}を、ほかの ${n} 個の素材にも使いました`);
      p.querySelectorAll('details').forEach((d, i) => { d.open = open[i]; }); const b = p.querySelectorAll('.card')[at].querySelector(`[data-share=${group}]`); p.scrollTop += b.getBoundingClientRect().top - top; b.focus({ preventScroll: true }); // 項目が増減しても、押したボタンの位置を保つ
    } }, tr('すべての素材に使う'));
    const outline = (l, m) => [field(tr('輪郭線'), select([['none', tr('なし')], ['worldCoordinates', tr('あり（長さで指定）')], ['screenCoordinates', tr('あり（画面の割合で指定）')]], l.outlineMode, v => { l.outlineMode = v; if (v !== 'none') l.outlineWidth ||= 0.002; show(); renderPanel(); })),
      l.outlineMode !== 'none' && [l.outlineMode === 'worldCoordinates' ? slider(l, 'outlineWidth', tr('太さ(mm)'), 10, 0.1, tr('輪郭線の太さ（ミリメートル）です'), 1000) : slider(l, 'outlineWidth', tr('太さ(%)'), 1, 0.01, tr('画面の高さに対する太さです'), 100), color(l, 'outlineColor', tr('輪郭線の色')), slider(l, 'outlineMix', tr('色なじみ'), 1, 0.05, tr('大きいほど、輪郭線の色に素材の色と影を掛け合わせます'))], share(m, 'outline', tr('輪郭線'))];
    const rim = (l, m) => h('details', {}, h('summary', {}, tr('リムライト')), color(l, 'rimColor', tr('縁の光の色')), slider(l, 'rimPower', tr('細さ'), 20, 0.1, tr('大きいほど縁だけが光ります')), slider(l, 'rimLift', tr('広がり'), 1, 0.01, tr('大きいほど内側まで光ります')), h('p', { className: 'sub' }, tr('色を黒にすると消えます。')), share(m, 'rim', tr('リムライト')));
    const glow = (l, m, src) => h('details', {}, h('summary', {}, tr('発光')), picker(tr('発光の画像'), m.maps.glow, m.maps.glow.bytes || src.emissiveTexture, async b => { await decode(b); if (!l.glowColor.some(v => v > 0)) l.glowColor = [1, 1, 1]; }), color(l, 'glowColor', tr('発光の色')), slider(l, 'glowStrength', tr('強さ'), 5, 0.05, tr('1 が標準です')), h('p', { className: 'sub' }, tr('色を黒にすると消えます。発光用の画像がない素材は、全体が同じ色で光ります。')), share(m, 'glow', tr('発光')));
    return [h('h2', {}, tr('素材')), state.materials.map((m, i) => { const src = state.doc.json.materials[i], has = m.bytes || src.pbrMetallicRoughness?.baseColorTexture;
      return h('section', { className: 'card' }, h('h3', {}, state.doc.json.materials[i].name ?? `material_${i}`),
        picker(tr('テクスチャ'), m, has, b => detectAlpha([m], b)), m.shading !== 'unlit' && picker(tr('法線マップ'), m.maps.normal, m.maps.normal.bytes || src.normalTexture, decode),
        field(tr('見た目'), select([['mtoon', tr('トゥーン（MToon）')], ['unlit', tr('陰影なし（Unlit）')], ['pbr', tr('写実的（PBR）')]], m.shading, v => { m.shading = v; refresh(); renderPanel(); })),
        m.shading === 'mtoon' && field(tr('影の明るさ'), h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: m.shade, onchange: ev => { m.shade = +ev.target.value; refresh(); } })),
        field(tr('透明'), select([['OPAQUE', tr('不透明')], ['MASK', tr('切り抜き')], ['BLEND', tr('半透明')]], m.alphaMode, v => { m.alphaMode = v; refresh(); })), toggle(tr('裏面も表示する'), m.doubleSided, v => { m.doubleSided = v; refresh(); }),
        m.shading === 'mtoon' && [outline(m.look, m), rim(m.look, m)].flat(2), m.shading !== 'unlit' && glow(m.look, m, src)); }), !state.materials.length && h('p', {}, tr('マテリアルがありません。'))];
  },
  meta() {
    const m = state.meta, set = k => e => { m[k] = e.target.value; status(); }, input = (k, t, hint, req) => field(t + (req ? tr('（必須）') : ''), h('input', { value: m[k], oninput: set(k) }), hint), pick = (k, t, o) => field(t, select(o, m[k], v => { m[k] = v; }));
    const t = state.thumbnail, old = state.doc.json.images?.[m.thumbnailImage], v = old && state.doc.json.bufferViews[old.bufferView], bytes = t.bytes ?? (v && state.doc.bin.slice(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength));
    const url = bytes ? URL.createObjectURL(new Blob([bytes], { type: imageMime(bytes) ?? '' })) : old?.uri, size = h('small', {}), done = () => { if (bytes) URL.revokeObjectURL(url); };
    const thumbnail = [h('h2', {}, tr('サムネイル')), url && h('div', { className: 'thumb' }, h('img', { src: url, alt: tr('サムネイル'), onload: e => { const { naturalWidth: a, naturalHeight: b } = e.target; size.textContent = `${a} × ${b}${a === b ? '' : tr('（正方形の画像をおすすめします）')}`; done(); }, onerror: () => { size.textContent = tr('この画像は表示できません'); done(); } }), size),
      picker(tr('画像'), t, !!url, async b => { await decode(b); t.captured = false; }), h('p', { className: 'sub' }, tr('撮影すると、今のプレビューの中央を正方形に切り取ります。「顔」で寄せてから撮ると便利です。')),
      h('div', { className: 'actions' }, h('button', { onclick: async () => { try { const b = await viewer.capture(1024, getComputedStyle($('.stage')).backgroundColor); Object.assign(t, { file: CAPTURED, bytes: b, captured: true }); status(); renderPanel(); } catch (e) { fail(e); } } }, tr('プレビューから撮影')), (url || t.file) && h('button', { onclick: () => { delete m.thumbnailImage; state.thumbnail = { file: '', bytes: null }; status(); renderPanel(); } }, tr('外す')))];
    return [...thumbnail.filter(Boolean), h('h2', {}, tr('作品の情報')), input('name', tr('アバター名'), '', true), input('authors', tr('作者'), tr('複数いる場合は「、」で区切ります。'), true), input('version', tr('モデルのバージョン')), input('copyrightInformation', tr('著作権表示')), input('contactInformation', tr('連絡先')), input('references', tr('参照元のURL')), input('thirdPartyLicenses', tr('第三者ライセンス')),
      h('h2', {}, tr('利用条件')), h('p', { className: 'sub' }, tr('初期値は最も厳しい設定です。元モデルの規約に合わせて変更してください。')),
      pick('avatarPermission', tr('アバターとして使える人'), [['onlyAuthor', tr('作者のみ')], ['onlySeparatelyLicensedPerson', tr('別途許可された人')], ['everyone', tr('全員')]]), pick('commercialUsage', tr('商用利用'), [['personalNonProfit', tr('個人の非営利のみ')], ['personalProfit', tr('個人の営利まで')], ['corporation', tr('法人も可')]]), pick('creditNotation', tr('クレジット表記'), [['required', tr('必要')], ['unnecessary', tr('不要')]]), pick('modification', tr('改変'), [['prohibited', tr('禁止')], ['allowModification', tr('許可（改変物の再配布は禁止）')], ['allowModificationRedistribution', tr('許可（改変物の再配布も可）')]]),
      [['allowRedistribution', tr('再配布を許可')], ['allowExcessivelyViolentUsage', tr('過度な暴力表現を許可')], ['allowExcessivelySexualUsage', tr('過度な性的表現を許可')], ['allowPoliticalOrReligiousUsage', tr('政治・宗教目的の利用を許可')], ['allowAntisocialOrHateUsage', tr('反社会的・憎悪表現を許可')]].map(([k, t]) => toggle(t, m[k], v => { m[k] = v; })), input('otherLicenseUrl', tr('その他ライセンスのURL'))];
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

// ---- 言語。index.html の文言は日本語で書いてあり、最初に集めて言語ごとに書き換える
const fixed = []; { const walk = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT); for (let n; (n = walk.nextNode());) if (n.nodeType === 3) { if (n.data.trim()) fixed.push([n.data.trim(), v => { n.data = v; }]); } else for (const k of ['aria-label', 'title']) if (n.hasAttribute(k)) fixed.push([n.getAttribute(k), v => n.setAttribute(k, v)]); }
function language(v) {
  setLang(v); document.documentElement.lang = getLang(); for (const [t, put] of fixed) put(tr(t)); const b = $('#lang'), en = getLang() === 'en'; b.textContent = en ? '日本語' : 'English'; b.lang = en ? 'ja' : 'en'; $('#notice').textContent = retell($('#notice').textContent);
  if (!state) return; const flags = () => [...document.querySelectorAll('#panel details')], open = flags().map(d => d.open); if (tab === 'nodes') viewer.highlight = -1; // 動かしているモーフと、開いている項目は保つ
  renderPanel(new Map([...morphValues].map(([m, x]) => [`${m.node}:${m.index}`, x]))); flags().forEach((d, i) => { d.open = open[i]; });
}
try { if (localStorage.getItem('lang') === 'en') language('en'); } catch { /* 保存を禁止しているブラウザでは、毎回日本語で始める */ }
$('#lang').addEventListener('click', () => { language(getLang() === 'en' ? 'ja' : 'en'); try { localStorage.setItem('lang', getLang()); } catch { /* 記憶できなくても切り替えはできる */ } });

// ---- 操作の登録
for (const i of document.querySelectorAll('input[data-open]')) i.addEventListener('change', e => { receive([...e.target.files]); e.target.value = ''; });
document.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drag'); }); document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drag'); });
document.addEventListener('drop', async e => { e.preventDefault(); document.body.classList.remove('drag'); try { receive(await fromDrop(e.dataTransfer)); } catch (x) { fail(x); } });
for (const row of document.querySelectorAll('[role=tablist]')) { const tabs = [...row.children]; tabs.forEach((b, i) => { b.addEventListener('click', () => { tab = b.dataset.tab ?? lastTab[b.dataset.group]; renderPanel(); }); b.addEventListener('keydown', e => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { const n = tabs[(i + d + tabs.length) % tabs.length]; n.focus(); n.click(); } }); }); }
$('#skeleton').addEventListener('change', () => { if (state) showSkeleton(); }); // パネルを作り直すと、動かしたモーフが初期値に戻る
$('#arms').addEventListener('input', e => { armDown = +e.target.value; applyPose(); });
$('#view').addEventListener('pointermove', follow); $('#front').addEventListener('click', () => viewer.turn(0)); $('#side').addEventListener('click', () => viewer.turn(Math.PI / 2)); $('#fit').addEventListener('click', () => viewer.frame()); $('#face').addEventListener('click', () => { const w = viewer.world[state.map.head]; if (w) viewer.frame([w[12], w[13] + 0.08, w[14]]); });
$('#export').addEventListener('click', exportVrm);

// ---- ローカル作業モード。引数で決めたモデルを開き、保存していない編集があれば閉じる前に確かめる
if (LOCAL) {
  document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); if (state && !isVrm() && !e.repeat) saveDiff(); } });
  window.addEventListener('beforeunload', e => { if (state?.local && diffText(state) !== state.saved) e.preventDefault(); });
  loadLocal().then(receive).catch(fail);
}
