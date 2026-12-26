// 画面の言語。日本語の文言を鍵にし、英語は en.js の対訳を使う。モデル内の名前を誤って訳さないよう、訳す文言だけに tr / msg / part を付ける
//   tr   今の言語の文字列
//   msg  tr と同じ。あとで retell で言い直せるように、元の文言を覚える。警告やエラーなど、出したあとも残るものに使う
//   part 文言の中に入れる部品。言い直すときに、一緒に訳される（文字列のまま入れたものは訳さない）
// どれも tr('文言') と tr`${n} 個` の両方の書き方ができる。鍵は、値の所を {0}、{1} … にした文言
import { EN } from './en.js';

let lang = 'ja'; const told = new Map(); // 出した文字列 → 部品
export const getLang = () => lang;
export const setLang = v => { lang = v === 'en' ? 'en' : 'ja'; };

class Part { constructor(key, args) { this.key = key; this.args = args; } toString() { return render(this, lang); } }
const show = (v, to) => v instanceof Part ? render(v, to) : Array.isArray(v) ? v.map(x => show(x, to)).join(to === 'en' ? ', ' : '、') : String(v);
const render = ({ key, args }, to) => (to === 'en' ? EN[key] ?? key : key.replace(/\|\w+$/, '')).replace(/\{(\d)\}/g, (_, i) => show(args[i], to)); // 「胸|bust」のように | で区切ると、同じ語を違う英語にできる

export const part = (s, ...args) => new Part(typeof s === 'string' ? s : s.reduce((a, b, i) => `${a}{${i - 1}}${b}`), args);
export const tr = (s, ...args) => String(part(s, ...args));
export function msg(s, ...args) { const p = part(s, ...args), out = String(p); told.set(out, p); return out; }
export const recall = text => told.get(text) ?? text; // msg で作った文字列を、部品に戻す
export function retell(text, to = lang) { const p = recall(text), out = show(p, to); if (p instanceof Part) told.set(out, p); return out; } // 言い直した文字列も、また言い直せる
