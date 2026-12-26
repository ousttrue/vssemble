// FBX バイナリ形式の読み取り。外部ライブラリは使わず、展開はブラウザ標準の DecompressionStream を使う。
import { msg } from './i18n.js';
const MAGIC = 'Kaydara FBX Binary  ';
const SIZE = { d: 8, l: 8, f: 4, i: 4, b: 1, c: 1 };
const MAX_ARRAY_BYTES = 1 << 30;

async function inflate(bytes, expected) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const out = new Uint8Array(expected); let n = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    if (n + value.length > expected) throw new Error(msg('FBXの圧縮データの長さが宣言と一致しません'));
    out.set(value, n); n += value.length;
  }
  if (n !== expected) throw new Error(msg('FBXの圧縮データが途中で切れています'));
  return out;
}
function typed(type, u8) {
  const buf = u8.byteOffset % 8 === 0 ? u8 : u8.slice();
  const T = { d: Float64Array, l: BigInt64Array, f: Float32Array, i: Int32Array, b: Uint8Array, c: Uint8Array }[type];
  return new T(buf.buffer, buf.byteOffset, buf.byteLength / SIZE[type]);
}

export async function parseFbx(buffer) {
  const u8 = new Uint8Array(buffer), dv = new DataView(buffer);
  const latin = new TextDecoder('latin1'), utf8 = new TextDecoder();
  if (u8.length < 27 || latin.decode(u8.subarray(0, 20)) !== MAGIC) {
    if (/^\s*;\s*FBX/.test(latin.decode(u8.subarray(0, 64)))) throw new Error(msg('ASCII形式のFBXには未対応です。バイナリ形式で書き出し直してください'));
    throw new Error(msg('FBXファイルとして認識できません'));
  }
  const version = dv.getUint32(23, true), big = version >= 7500;
  if (version < 7000) throw new Error(msg`FBX ${version / 1000} は古いため未対応です。FBX 7.4 以降で書き出し直してください`);
  const jobs = [];
  const word = p => big ? Number(dv.getBigUint64(p, true)) : dv.getUint32(p, true), W = big ? 8 : 4;

  function readNode(p, limit, depth) {
    if (depth > 64) throw new Error(msg('FBXの階層が深すぎます'));
    if (p + W * 3 + 1 > limit) return null;
    const end = word(p), count = word(p + W); let q = p + W * 3;
    if (!end) return null;
    if (end <= p || end > limit) throw new Error(msg('FBXのノード長が不正です'));
    const len = u8[q++], node = { name: latin.decode(u8.subarray(q, q + len)), props: [], children: [], end }; q += len;
    const propEnd = q + word(p + W * 2);
    if (propEnd > end) throw new Error(msg('FBXのプロパティ長が不正です'));
    for (let i = 0; i < count; i++) {
      const t = String.fromCharCode(u8[q++]);
      if (t === 'Y') { node.props.push(dv.getInt16(q, true)); q += 2; }
      else if (t === 'C' || t === 'B') node.props.push(u8[q++]);
      else if (t === 'I') { node.props.push(dv.getInt32(q, true)); q += 4; }
      else if (t === 'F') { node.props.push(dv.getFloat32(q, true)); q += 4; }
      else if (t === 'D') { node.props.push(dv.getFloat64(q, true)); q += 8; }
      else if (t === 'L') { node.props.push(dv.getBigInt64(q, true).toString()); q += 8; } // ID は文字列で扱う
      else if (t === 'S' || t === 'R') {
        const n = dv.getUint32(q, true); q += 4; if (q + n > propEnd) throw new Error(msg('FBXの文字列長が不正です'));
        const s = u8.subarray(q, q + n); node.props.push(t === 'S' ? utf8.decode(s) : s); q += n;
      } else if (SIZE[t]) {
        const n = dv.getUint32(q, true), enc = dv.getUint32(q + 4, true), comp = dv.getUint32(q + 8, true); q += 12;
        const raw = n * SIZE[t], stored = enc ? comp : raw;
        if (raw > MAX_ARRAY_BYTES || q + stored > propEnd) throw new Error(msg('FBXの配列長が不正です'));
        const src = u8.subarray(q, q + stored), slot = node.props.length; q += stored; node.props.push(null);
        if (enc) jobs.push(async () => { node.props[slot] = typed(t, await inflate(src, raw)); });
        else node.props[slot] = typed(t, src);
      } else throw new Error(msg`FBXの未知のデータ型です: ${t}`);
    }
    q = propEnd;
    while (q < end) { const c = readNode(q, end, depth + 1); if (!c) break; node.children.push(c); q = c.end; }
    return node;
  }
  const roots = [];
  for (let p = 27; ;) { const n = readNode(p, u8.length, 0); if (!n) break; roots.push(n); p = n.end; }
  for (let i = 0; i < jobs.length; i += 16) await Promise.all(jobs.slice(i, i + 16).map(j => j()));
  return { version, roots };
}

export const child = (n, name) => n?.children.find(c => c.name === name);
export const value = (n, name, i = 0) => child(n, name)?.props[i];
export const cleanName = s => String(s ?? '').split('\0')[0];
export function properties(n) {
  const out = {};
  for (const p of child(n, 'Properties70')?.children ?? []) { const v = p.props.slice(4); out[p.props[0]] = v.length > 1 ? v : v[0]; }
  return out;
}
