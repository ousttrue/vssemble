import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { EN } from '../src/en.js'; import { msg, part, recall, retell, setLang, tr } from '../src/i18n.js'; import { BONES, checkHumanoid } from '../src/humanoid.js'; import { MUSCLES } from '../src/muscles.js'; import { PRESETS } from '../src/expressions.js';

// JS の文字列とテンプレートを取り出す。{s,e,quasis,exprs,depth}
const JA = /[\u3000-\u30ff\u4e00-\u9fff\uff00-\uffef]/;
function scan(src) { const out = []; 
  const code = (i, depth, end) => { let last = ''; while (i < src.length) { const c = src[i], n = src[i + 1];
    if (end && c === '}') return i; if (c === '{') { i = code(i + 1, depth, true) + 1; last = '}'; continue; }
    if (c === '/' && n === '/') { i = src.indexOf('\n', i); if (i < 0) return src.length; continue; } if (c === '/' && n === '*') { i = src.indexOf('*/', i) + 2; continue; }
    if (c === '/' && !/[\w$)\]}]/.test(last)) { let cls = false; for (i++; cls || src[i] !== '/'; i++) { if (src[i] === '\\') i++; else if (src[i] === '[') cls = true; else if (src[i] === ']') cls = false; } i++; while (/[a-z]/.test(src[i])) i++; last = 'x'; continue; }
    if (c === "'" || c === '"') { const s = i; for (i++; src[i] !== c; i++) if (src[i] === '\\') i++; i++; out.push({ s, e: i, depth, quasis: [src.slice(s + 1, i - 1)] }); last = 'x'; continue; }
    if (c === '`') { const o = { s: i, depth, quasis: [] }; out.push(o); let q = ++i; for (;;) { if (src[i] === '\\') { i += 2; continue; } if (src[i] === '`') { o.quasis.push(src.slice(q, i)); break; } if (src[i] === '$' && src[i + 1] === '{') { o.quasis.push(src.slice(q, i)); i = code(i + 2, depth + (JA.test(o.quasis.join('')) ? 1 : 0), true) + 1; q = i; continue; } i++; } i++; o.e = i; last = 'x'; continue; }
    if (!/\s/.test(c)) last = c; i++; } return i; };
  code(0, 0); return out.map(o => ({ ...o, key: Function('return `' + o.quasis.map((q, i) => (i ? `{${i - 1}}` : '') + q.replace(/`/g, '\\`').replace(/\$\{/g, '\\${')).join('') + '`')() })); }
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), files = fs.readdirSync(new URL('../src/', import.meta.url)).filter(f => f.endsWith('.js') && !['en.js', 'i18n.js'].includes(f)), holes = s => (s.match(/\{\d\}/g) ?? []).sort().join();
// 訳さないもの。書き出すデータに入る文字列と、組み合わせて使う表の部品（表は下のテストで調べる）
const DATA = new Set(['VRM 0.x の otherPermissionUrl: {0}', 'VRM 0.x の licenseName: {0}', '表情{0}', '日本語']);
test('コードにある日本語の文言は、すべて英語の対訳を持つ', () => {
  const lost = files.filter(f => f !== 'humanoid.js').flatMap(f => scan(read(`src/${f}`)).map(o => o.key).filter(k => JA.test(k) && !k.startsWith('#version') && !DATA.has(k) && !(k in EN)).map(k => `${f}: ${k}`)); assert.deepEqual(lost, []);
  const src = read('src/humanoid.js'), marked = scan(src).filter(o => JA.test(o.key) && /(msg|part)\(?$/.test(src.slice(0, o.s))).map(o => o.key); assert.ok(marked.length > 4); assert.deepEqual(marked.filter(k => !(k in EN)), []);
});
test('表と index.html の文言も、すべて英語の対訳を持つ', () => {
  const html = read('index.html').replace(/<path[^>]*>/g, ''), texts = [...html.matchAll(/>([^<>]+)</g), ...html.matchAll(/(?:aria-label|title)="([^"]+)"/g)].map(m => m[1].trim()).filter(t => JA.test(t)); assert.ok(texts.length > 30);
  const labels = [...texts, ...BONES.map(b => b.label), ...PRESETS.flatMap(p => [p[1], p[2]]), ...[...MUSCLES.values()].flat().flatMap(m => [m.label, m.positive])]; assert.deepEqual([...new Set(labels)].filter(t => !(t in EN)), []);
});
test('対訳は、値の入る所が同じで、日本語が残っていない', () => { for (const [k, v] of Object.entries(EN)) { assert.equal(holes(v), holes(k), k); assert.ok(!JA.test(v), `${k}: ${v}`); } });
test('言語を切り替えると、出したあとの文言も言い直し、モデル内の名前は訳さない', () => {
  try {
    assert.equal(tr('頭'), '頭'); assert.equal(tr('胸|bust'), '胸'); const [error] = checkHumanoid({ nodes: [] }, {}), w = msg`差分ファイルにある次のものが、モデルに見つかりません: ${[part`ノード「${'頭'}」`, part`モーフ「${'{0}'}」`]}`; assert.equal(w, '差分ファイルにある次のものが、モデルに見つかりません: ノード「頭」、モーフ「{0}」');
    setLang('en'); assert.equal(retell(w), 'These items in the diff file were not found in the model: node “頭”, morph “{0}”'); assert.equal(retell(error), 'Required bone “Hips” is not set'); assert.equal(retell(retell(w), 'ja'), w); assert.equal(retell('頭'), '頭');
    const e = checkHumanoid({ nodes: [] }, {})[0]; assert.equal(e, 'Required bone “Hips” is not set'); assert.equal(retell(e, 'ja'), '必須ボーン「腰」が未設定です'); assert.equal(msg`${'a.json'}: ${recall(e)}`, 'a.json: Required bone “Hips” is not set'); assert.equal(tr('胸|bust'), 'Bust'); assert.equal(tr('胸'), 'Chest');
  } finally { setLang('ja'); }
});
