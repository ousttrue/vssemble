// VRM 1.0 ヒューマノイドの定義と、名前・階層からの自動割り当て
import { msg, part } from './i18n.js';
const SIDES = ['left', 'right'], cap = s => s[0].toUpperCase() + s.slice(1);
const F = { Thumb: ['Metacarpal', 'Proximal', 'Distal'], Index: ['Proximal', 'Intermediate', 'Distal'], Middle: ['Proximal', 'Intermediate', 'Distal'], Ring: ['Proximal', 'Intermediate', 'Distal'], Little: ['Proximal', 'Intermediate', 'Distal'] };
// [ボーン名, 日本語名, 必須, 親候補（近い順）]
export const BONES = [
  ['hips', '腰', true, null], ['spine', '背骨', true, 'hips'], ['chest', '胸', false, 'spine'], ['upperChest', '上胸', false, 'chest'],
  ['neck', '首', false, 'upperChest'], ['head', '頭', true, 'neck'], ['jaw', 'あご', false, 'head'],
  ...SIDES.flatMap(s => { const j = s === 'left' ? '左' : '右'; return [
    [s + 'Eye', j + '目', false, 'head'], [s + 'Shoulder', j + '肩', false, 'upperChest'], [s + 'UpperArm', j + '上腕', true, s + 'Shoulder'], [s + 'LowerArm', j + '前腕', true, s + 'UpperArm'], [s + 'Hand', j + '手', true, s + 'LowerArm'],
    [s + 'UpperLeg', j + '太もも', true, 'hips'], [s + 'LowerLeg', j + 'すね', true, s + 'UpperLeg'], [s + 'Foot', j + '足', true, s + 'LowerLeg'], [s + 'Toes', j + 'つま先', false, s + 'Foot'],
    ...Object.entries(F).flatMap(([f, segs]) => segs.map((g, i) => [s + f + g, `${j}${{ Thumb: '親指', Index: '人差し指', Middle: '中指', Ring: '薬指', Little: '小指' }[f]}${i + 1}`, false, i ? s + f + segs[i - 1] : s + 'Hand']))]; }),
].map(([name, label, required, parent]) => ({ name, label, required, parent, finger: /Thumb|Index|Middle|Ring|Little/.test(name) }));
export const boneDef = new Map(BONES.map(b => [b.name, b]));

export function parentMap(json) { const p = new Array(json.nodes.length).fill(-1); json.nodes.forEach((n, i) => n.children?.forEach(c => { p[c] = i; })); return p; }

const JP = { 腰: 'hips', 下半身: null, 上半身: 'spine', 上半身2: 'chest', 首: 'neck', 頭: 'head', 目: 'eye', 肩: 'shoulder', 腕: 'upperarm', ひじ: 'lowerarm', 手首: 'hand', 足: 'upperleg', ひざ: 'lowerleg', 足首: 'foot', つま先: 'toes' };
function parse(raw) {
  let n = raw.replace(/_\d+$/, m => m).replace(/^.*:/, '').replace(/^mixamorig\d*_?/i, '').replace(/^Character\d*_/i, '').replace(/^J_(Bip|Adj|Sec)_/i, '').replace(/^(Bip\d+|ValveBiped|DEF|ORG)[-_ .]+/i, '');
  let side = null;
  const jp = n.match(/^([左右])(.+)$/); if (jp) { side = jp[1] === '左' ? 'left' : 'right'; n = jp[2]; }
  if (n in JP) return { side, key: JP[n], num: null };
  const tests = [[/left/i, 'left'], [/right/i, 'right'], [/(^|[_\-. ])L(?=$|[_\-. ])/i, 'left'], [/(^|[_\-. ])R(?=$|[_\-. ])/i, 'right'], [/^L(?=[A-Z])/, 'left'], [/^R(?=[A-Z])/, 'right']];
  if (!side) for (const [re, s] of tests) if (re.test(n)) { side = s; n = n.replace(re, ' '); break; }
  n = n.replace(/^C[_ .]/, '');
  const num = n.match(/(\d+)\D*$/)?.[1]; const key = n.toLowerCase().replace(/[^a-z]/g, '');
  return { side, key, num: num ? +num : null };
}
const SIMPLE = { hips: 'hips', hip: 'hips', pelvis: 'hips', chest: 'chest', upperchest: 'upperChest', neck: 'neck', head: 'head', jaw: 'jaw' };
const LIMB = { shoulder: 'Shoulder', clavicle: 'Shoulder', collar: 'Shoulder', upperarm: 'UpperArm', uparm: 'UpperArm', lowerarm: 'LowerArm', forearm: 'LowerArm', elbow: 'LowerArm', hand: 'Hand', wrist: 'Hand', upperleg: 'UpperLeg', upleg: 'UpperLeg', thigh: 'UpperLeg', lowerleg: 'LowerLeg', knee: 'LowerLeg', shin: 'LowerLeg', calf: 'LowerLeg', foot: 'Foot', ankle: 'Foot', toe: 'Toes', toes: 'Toes', toebase: 'Toes', toeend: null, eye: 'Eye', eyeball: 'Eye' };

export function autoMap(json) {
  const map = {}, parent = parentMap(json), jointSet = new Set((json.skins ?? []).flatMap(s => s.joints));
  // スキンのジョイントとその祖先だけを候補にする
  const cand = new Set(); for (let j of jointSet) while (j >= 0) { cand.add(j); j = parent[j]; }
  const list = [...(cand.size ? cand : json.nodes.keys())].filter(i => json.nodes[i].mesh === undefined).sort((a, b) => a - b).map(i => ({ i, ...parse(json.nodes[i].name ?? '') }));
  const set = (b, i) => { if (b && map[b] === undefined && !Object.values(map).includes(i)) map[b] = i; };
  const has = k => list.some(x => x.side && x.key === k);
  const legIsLower = ['upleg', 'upperleg', 'thigh'].some(has), armIsLower = ['upperarm', 'uparm'].some(has) && !['forearm', 'lowerarm', 'elbow'].some(has);
  const depth = i => { let d = 0; while ((i = parent[i]) >= 0) d++; return d; };
  list.filter(x => !x.side && x.key === 'spine').sort((a, b) => depth(a.i) - depth(b.i)).forEach((x, k) => set(['spine', 'chest', 'upperChest'][k], x.i));
  const fingers = {};
  for (const x of list) {
    if (!x.side) { set(SIMPLE[x.key], x.i); continue; }
    const f = x.key?.match(/(thumb|index|middle|ring|little|pinky)/)?.[1];
    if (f && !/toe|end|tip$/.test(x.key)) { (fingers[x.side + cap(f === 'pinky' ? 'little' : f)] ??= []).push(x); continue; }
    const seg = x.key === 'arm' ? (armIsLower ? 'LowerArm' : 'UpperArm') : x.key === 'leg' ? (legIsLower ? 'LowerLeg' : 'UpperLeg') : LIMB[x.key];
    if (seg) set(x.side + seg, x.i);
  }
  // 指は名前の揺れが大きいため、階層の深さ順で3節に割り当てる
  for (const [k, xs] of Object.entries(fingers)) {
    const finger = k.replace(/^(left|right)/, ''); let s = xs.sort((a, b) => depth(a.i) - depth(b.i));
    if (finger !== 'Thumb') s = s.filter(x => !/metacarpal|palm/.test(x.key));
    s.slice(0, 3).forEach((x, i) => set(k + F[finger][i], x.i));
  }
  if (map.upperChest !== undefined && map.chest === undefined) { map.chest = map.upperChest; delete map.upperChest; }
  return map;
}

export function checkHumanoid(json, map) {
  const errors = [], parent = parentMap(json), used = new Map();
  for (const b of BONES) {
    const i = map[b.name];
    if (i === undefined) { if (b.required) errors.push(msg`必須ボーン「${part(b.label)}」が未設定です`); continue; }
    if (used.has(i)) errors.push(msg`「${part(b.label)}」と「${part(used.get(i))}」が同じノードを指しています`); used.set(i, b.label);
    let p = b.parent; while (p && map[p] === undefined) p = boneDef.get(p).parent;
    if (p) { let a = parent[i]; while (a >= 0 && a !== map[p]) a = parent[a]; if (a < 0) errors.push(msg`「${part(b.label)}」が「${part(boneDef.get(p).label)}」の子孫になっていません`); }
  }
  if (map.upperChest !== undefined && map.chest === undefined) errors.push(msg('「上胸」を使うには「胸」の設定が必要です'));
  for (const s of SIDES) for (const [f, g] of Object.entries(F)) for (let k = 1; k < 3; k++) if (map[s + f + g[k]] !== undefined && map[s + f + g[k - 1]] === undefined) errors.push(msg`「${part(boneDef.get(s + f + g[k]).label)}」を使うには「${part(boneDef.get(s + f + g[k - 1]).label)}」の設定が必要です`);
  return errors;
}
