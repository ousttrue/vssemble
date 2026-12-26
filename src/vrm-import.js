// 既存の VRM 1.0 の設定 → 編集状態。画面で編集できない項目は元の値（raw など）を持っておき、compose でそのまま書き戻す
import { msg } from './i18n.js';
import { BONES, parentMap } from './humanoid.js';
import { PRESETS, newExpression } from './expressions.js';
import { kindOf } from './springs.js';
import { defaultMeta, defaultLookAt } from './vrm.js';

export const ENUMS = { avatarPermission: ['onlyAuthor', 'onlySeparatelyLicensedPerson', 'everyone'], commercialUsage: ['personalNonProfit', 'personalProfit', 'corporation'], creditNotation: ['required', 'unnecessary'], modification: ['prohibited', 'allowModification', 'allowModificationRedistribution'] };
const num = (v, d) => Number.isFinite(v) ? v : d, vec = (v, d) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) ? v : d, list = v => Array.isArray(v) ? v : [];

export const isVrm1 = json => /^1\.0/.test(json.extensions?.VRMC_vrm?.specVersion ?? '');

// 利用条件は、欠けている項目や不明な値を最も厳しい設定にする
function importMeta(json, src = {}) {
  const meta = defaultMeta(), text = v => typeof v === 'string' ? v : '';
  for (const [k, d] of Object.entries(meta)) if (k in ENUMS) { if (ENUMS[k].includes(src[k])) meta[k] = src[k]; } else if (typeof d === 'boolean') meta[k] = src[k] === true; else meta[k] = text(src[k]);
  meta.raw = {}; for (const k of ['authors', 'references']) { const v = list(src[k]).filter(x => typeof x === 'string'); meta[k] = v.join('、'); meta.raw[k] = { text: meta[k], value: v }; } // 名前に「,」を含む場合のため、元の配列も持つ
  if (json.images?.[src.thumbnailImage]) meta.thumbnailImage = src.thumbnailImage;
  return meta;
}

function importExpressions(json, src = {}, warnings) {
  const out = {}; let lost = 0; for (const [name] of PRESETS) out[name] = newExpression();
  const put = (name, e, custom) => {
    const binds = list(e.morphTargetBinds).filter(b => json.meshes[json.nodes[b.node]?.mesh]?.primitives[0].targets?.[b.index]).map(b => ({ node: b.node, index: b.index, weight: num(b.weight, 1) })); lost += list(e.morphTargetBinds).length - binds.length;
    const extra = {}; for (const k of ['materialColorBinds', 'textureTransformBinds']) { const v = list(e[k]).filter(b => json.materials?.[b.material]); if (v.length) extra[k] = structuredClone(v); }
    const x = { ...newExpression(), binds, isBinary: e.isBinary === true, ...(custom && { custom: true }), ...(Object.keys(extra).length && { extra }) };
    for (const k of ['overrideBlink', 'overrideLookAt', 'overrideMouth']) if (['none', 'block', 'blend'].includes(e[k])) x[k] = e[k];
    out[name] = x;
  };
  for (const [k, e] of Object.entries(src.preset ?? {})) if (Object.hasOwn(out, k)) put(k, e, false);
  for (const [k, e] of Object.entries(src.custom ?? {})) if (k !== '__proto__') put(Object.hasOwn(out, k) ? `${k}_custom` : k, e, true);
  if (lost) warnings.push(msg`表情の割り当てのうち、モーフが見つからない ${lost} 件を除きました`);
  return out;
}

const RANGES = { rangeMapHorizontalInner: 'horizontal', rangeMapHorizontalOuter: 'horizontal', rangeMapVerticalDown: 'vertical', rangeMapVerticalUp: 'vertical' };
function importLookAt(map, src) {
  if (!src) return defaultLookAt(map);
  const look = defaultLookAt(map); if (['bone', 'expression'].includes(src.type)) look.type = src.type;
  if (look.type === 'bone') { look.horizontal = num(src.rangeMapHorizontalOuter?.outputScale, 10); look.vertical = num(src.rangeMapVerticalDown?.outputScale, 10); }
  look.horizontalInput = num(src.rangeMapHorizontalOuter?.inputMaxValue, 90); look.verticalInput = num(src.rangeMapVerticalDown?.inputMaxValue, 90);
  look.raw = { type: look.type, horizontal: look.horizontal, vertical: look.vertical, horizontalInput: look.horizontalInput, verticalInput: look.verticalInput, offset: vec(src.offsetFromHeadBone), ranges: structuredClone(Object.fromEntries(Object.keys(RANGES).filter(k => src[k]).map(k => [k, src[k]]))) };
  return look;
}

// 揺れものは、もとの joint ごとの値を chain.joints に持つ。スライダーを動かすと、その項目だけ全体に上書きする
function importSprings(json, src, warnings) {
  const parent = parentMap(json), node = i => Number.isInteger(i) && json.nodes[i] !== undefined, used = new Set(), groups = new Map(); let lost = 0;
  const shapes = list(src.colliders).map((c, id) => { const s = c.shape?.capsule ?? c.shape?.sphere; return node(c.node) && s ? { id, node: c.node, offset: vec(s.offset, [0, 0, 0]), ...(c.shape.capsule && { tail: vec(s.tail, [0, 0, 0]) }), radius: num(s.radius, 0), ...(c.extensions && { extensions: structuredClone(c.extensions) }) } : null; });
  const colliders = list(src.colliderGroups).map((g, i) => ({ part: `group${i}`, label: g.name || msg`グループ${i + 1}`, name: g.name, imported: true, on: true, size: 1, shapes: list(g.colliders).map(c => shapes[c]).filter(Boolean) }));
  for (const s of list(src.springs)) {
    const joints = structuredClone(list(s.joints)), under = (a, b) => { let n = parent[b]; while (n >= 0 && n !== a) n = parent[n]; return n === a; };
    if (joints.length < 2 || !joints.every((j, i) => node(j.node) && !used.has(j.node) && (!i || under(joints[i - 1].node, j.node)))) { lost++; continue; }
    joints.forEach((j, i) => { used.add(j.node); if (i < joints.length - 1) Object.assign(j, { hitRadius: num(j.hitRadius, 0), stiffness: num(j.stiffness, 1), gravityPower: num(j.gravityPower, 0), gravityDir: vec(j.gravityDir, [0, -1, 0]), dragForce: num(j.dragForce, 0.5) }); });
    const nodes = joints.map(j => j.node), hits = list(s.colliderGroups).filter(i => colliders[i]).map(i => colliders[i].part), [kind, label] = kindOf([s.name ?? '', ...nodes.map(i => json.nodes[i].name ?? '')]);
    if (!groups.has(kind)) { const { stiffness, gravityPower, dragForce, hitRadius } = joints[0]; groups.set(kind, { kind, label, on: true, stiffness, gravityPower, dragForce, hitRadius, hits: [], collide: false, chains: [] }); }
    const g = groups.get(kind); g.hits = [...new Set([...g.hits, ...hits])]; g.collide = g.hits.length > 0; g.chains.push({ nodes, end: true, on: true, name: s.name, joints, hits, ...(node(s.center) && { center: s.center }) });
  }
  if (lost) warnings.push(msg`揺れものの設定のうち、仕様に合わない ${lost} 件を除きました`);
  return { springs: [...groups.values()], colliders };
}

// 自動割り当てで作った state を、既存の設定で置き換える
export function importVrm(state) {
  const { json } = state.doc, src = json.extensions.VRMC_vrm, warnings = state.warnings, known = new Set(BONES.map(b => b.name));
  const human = Object.entries(src.humanoid?.humanBones ?? {}).filter(([k, b]) => known.has(k) && json.nodes[b?.node]); if (human.length) state.map = Object.fromEntries(human.map(([k, b]) => [k, b.node]));
  const name = state.meta.name; state.meta = importMeta(json, src.meta); state.meta.name ||= name;
  state.expressions = importExpressions(json, src.expressions, warnings); state.lookAt = importLookAt(state.map, src.lookAt);
  state.firstPerson = new Map(list(src.firstPerson?.meshAnnotations).filter(a => ['auto', 'both', 'thirdPersonOnly', 'firstPersonOnly'].includes(a.type)).map(a => [a.node, a.type]));
  const spring = json.extensions.VRMC_springBone; if (spring) Object.assign(state, importSprings(json, spring, warnings)); else for (const g of state.springs) g.on = false; // 揺れものがない VRM に、勝手に足さない
  state.materials.forEach((m, i) => {
    const mt = json.materials[i].extensions?.VRMC_materials_mtoon, ext = json.materials[i].extensions; m.shading = mt ? 'mtoon' : ext?.KHR_materials_unlit ? 'unlit' : 'pbr'; if (!mt) return;
    const base = Math.max(...(json.materials[i].pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1]).slice(0, 3)), shade = Math.max(...vec(mt.shadeColorFactor, [1, 1, 1]));
    m.shade = base > 0 ? Math.min(1, shade / base) : 0.8; m.raw = { mtoon: structuredClone(mt), shade: m.shade };
  });
  state.info = { ...state.info, format: state.info.vrm0 ? 'VRM 0.x' : 'VRM 1.0' };
  if (state.info.vrm0) return; // 0.x には改変の項目がない。知らせる内容は vrm0.js が決める
  if (src.meta?.modification === 'prohibited' || !ENUMS.modification.includes(src.meta?.modification)) warnings.push(msg('元の利用条件では改変が禁止されています。権利者でない場合は、編集や書き出しをしないでください'));
}
