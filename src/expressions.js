// 表情プリセットと、モーフ名からの自動割り当て
import { readAccessor } from './glb.js';
export const PRESETS = [
  ['happy', '喜', '感情'], ['angry', '怒', '感情'], ['sad', '哀', '感情'], ['relaxed', '楽', '感情'], ['surprised', '驚', '感情'],
  ['aa', 'あ', '口'], ['ih', 'い', '口'], ['ou', 'う', '口'], ['ee', 'え', '口'], ['oh', 'お', '口'],
  ['blink', '両目', 'まばたき'], ['blinkLeft', '左目', 'まばたき'], ['blinkRight', '右目', 'まばたき'],
  ['lookUp', '上', '視線'], ['lookDown', '下', '視線'], ['lookLeft', '左', '視線'], ['lookRight', '右', '視線'], ['neutral', '無表情', 'その他'],
];
// 先に書いたものを優先。VRChat / VRoid / MMD / ARKit でよくある名前
const RULES = {
  happy: [/^(joy|happy|fun)$/, /(eye|face|fcl_all).*(joy|smile(?!\d))/, /^(笑い|にこり|にっこり)$/], angry: [/(all|face).*angry/, /^angry$/, /brow.*angry/, /^怒り$/], sad: [/(all|face).*(sorrow|sad)/, /^(sad|sorrow)$/, /brow.*(sad|sorrow)/, /^(困る|悲しい|哀)$/],
  relaxed: [/^(relaxed|fun)$/, /all.*fun/, /eye.*smile2/, /^(なごみ|和み)$/], surprised: [/^surprised?$/, /(all|eye|face).*surprised?/, /^びっくり$/],
  aa: [/^(a|aa|あ)$/, /(vrc|v|mth|mouth)[._ ]*(a|aa)$/], ih: [/^(i|ih|い)$/, /(vrc|v|mth|mouth)[._ ]*(i|ih)$/], ou: [/^(u|ou|う)$/, /(vrc|v|mth|mouth)[._ ]*(u|ou)$/], ee: [/^(e|ee|え)$/, /(vrc|v|mth|mouth)[._ ]*(e|ee)$/], oh: [/^(o|oh|お)$/, /(vrc|v|mth|mouth)[._ ]*(o|oh)$/],
  blink: [/^(blink|まばたき)$/, /(eye|eyes|fcl_eye|vrc)[._ ]*(blink|close)$/],
  blinkLeft: [/(blink|wink|close|まばたき)[._ ]*(l|left)$/, /^ウィンク$/], blinkRight: [/(blink|wink|close|まばたき)[._ ]*(r|right)$/, /^ウィンク右$/],
  lookUp: [/look[._ ]*up$/], lookDown: [/look[._ ]*down$/], lookLeft: [/look[._ ]*left$/], lookRight: [/look[._ ]*right$/],
};
export function listMorphs(json) {
  const out = [];
  json.nodes.forEach((n, node) => { if (n.mesh === undefined) return; const m = json.meshes[n.mesh], c = m.primitives[0].targets?.length ?? 0;
    const names = m.extras?.targetNames ?? m.primitives[0].extras?.targetNames ?? [];
    for (let index = 0; index < c; index++) out.push({ node, index, name: names[index] ?? `morph_${index}`, mesh: n.name ?? m.name ?? '', initial: m.weights?.[index] ?? 0 }); });
  return out;
}
// 画面で決めた値（モーフ → ウェイト）を、初期ウェイトに足す形にする
export const morphBinds = values => [...values].map(([m, v]) => ({ node: m.node, index: m.index, weight: v - m.initial })).filter(b => b.weight);
// 片目だけのウィンクが左右どちらかを、動く頂点の位置から判定する（+X がモデルの左）
function morphSide(doc, m) {
  let sum = 0, tot = 0;
  for (const p of doc.json.meshes[doc.json.nodes[m.node].mesh].primitives) {
    const t = p.targets[m.index].POSITION; if (t === undefined) continue; const d = readAccessor(doc, t), b = readAccessor(doc, p.attributes.POSITION);
    for (let i = 0; i < d.length; i += 3) { const l = Math.hypot(d[i], d[i+1], d[i+2]); sum += b[i] * l; tot += l * Math.abs(b[i]); }
  }
  return tot && Math.abs(sum / tot) > 0.6 ? (sum > 0 ? 'blinkLeft' : 'blinkRight') : null;
}
export function autoExpressions(doc) {
  const morphs = listMorphs(doc.json), out = {};
  for (const [name] of PRESETS) out[name] = newExpression();
  for (const [k, rules] of Object.entries(RULES)) for (const re of rules) {
    const hit = morphs.find(m => re.test(m.name.toLowerCase().replace(/^.*blendshape\d*\./, '')));
    if (hit) { out[k].binds.push({ node: hit.node, index: hit.index, weight: 1 }); break; }
  }
  const wink = morphs.find(m => /wink$/i.test(m.name));
  if (wink) { const s = morphSide(doc, wink); if (s && !out[s].binds.length) out[s].binds.push({ node: wink.node, index: wink.index, weight: 1 }); }
  // 笑顔などで目を閉じるモーフは、まばたきと重なると破綻するため抑制する
  for (const k of ['happy', 'relaxed']) if (out[k].binds.some(b => /eye.*(smile|joy)|笑|なごみ|和み/i.test(morphs.find(m => m.node === b.node && m.index === b.index).name))) out[k].overrideBlink = 'block';
  return out;
}
// 何か割り当てられているか
export const isFilled = e => !!e && (e.binds.length > 0 || e.colorBinds.length > 0 || e.uvBinds.length > 0);
// binds はモーフ、colorBinds と uvBinds は素材の色とテクスチャの位置（material-binds.js）
export const newExpression = () => ({ binds: [], colorBinds: [], uvBinds: [], isBinary: false, overrideBlink: 'none', overrideLookAt: 'none', overrideMouth: 'none' });
