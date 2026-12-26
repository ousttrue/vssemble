// TGA → PNG。ブラウザは TGA を表示できず、glTF にも入れられないため、読み込むときに PNG へ変える
// Canvas を通すと半透明の画素の色が崩れるので、PNG も自前で書く
import { imageMime } from './vrm.js';

const MAX = 16384; // 壊れたヘッダーで巨大な領域を確保しないための、一辺の上限
// TGA には先頭の目印がないので、ヘッダーの値の組み合わせで見分ける
function header(b) {
  if (!b || b.length < 18) return null;
  const u16 = i => b[i] | b[i + 1] << 8, mapped = b[1], type = b[2] & 7, rle = (b[2] & 8) !== 0, width = u16(12), height = u16(14), depth = b[16], mapDepth = b[7];
  if ((b[2] & ~11) || !type || mapped > 1 || !width || !height || width > MAX || height > MAX || (b[17] & 0xc0)) return null;
  if (type === 1 ? !mapped || depth !== 8 || ![15, 16, 24, 32].includes(mapDepth) : type === 2 ? ![15, 16, 24, 32].includes(depth) : depth !== 8) return null;
  return { type, rle, width, height, depth, attr: b[17] & 15, right: !!(b[17] & 16), top: !!(b[17] & 32), mapFirst: u16(3), mapDepth, map: 18 + b[0], mapSize: mapped ? u16(5) * (mapDepth + 7 >> 3) : 0 };
}
// { width, height, data（左上から RGBA）, opaque }。TGA でないか、データが途中で切れていれば null
export function decodeTga(b) {
  const o = header(b); if (!o) return null; const { type, rle, width, height, depth, map } = o, count = width * height, size = depth + 7 >> 3; let p = map + o.mapSize;
  if (rle ? Math.ceil(count / 128) * (size + 1) > b.length - p : count * size > b.length - p) return null;
  let raw = b.subarray(p, p + count * size);
  if (rle) { raw = new Uint8Array(count * size);
    for (let at = 0; at < raw.length;) { if (p >= b.length) return null; const c = b[p++], n = ((c & 127) + 1) * size, end = Math.min(raw.length, at + n);
      if (c & 128) { if (p + size > b.length) return null; for (; at < end; at++) raw[at] = b[p + at % size]; p += size; }
      else { if (p + end - at > b.length) return null; raw.set(b.subarray(p, p + end - at), at); p += n; at = end; } } }
  const data = new Uint8Array(count * 4), bits = type === 1 ? o.mapDepth : depth, hasAlpha = bits === 32 || bits === 16 && o.attr > 0; let opaque = true, clear = true;
  const color = (s, i, d) => {
    if (bits === 8) { data[d] = data[d + 1] = data[d + 2] = s[i]; data[d + 3] = 255; }
    else if (bits < 24) { const v = s[i] | s[i + 1] << 8, c = n => { const x = v >> n & 31; return x << 3 | x >> 2; }; data[d] = c(10); data[d + 1] = c(5); data[d + 2] = c(0); data[d + 3] = hasAlpha && !(v & 0x8000) ? 0 : 255; }
    else { data[d] = s[i + 2]; data[d + 1] = s[i + 1]; data[d + 2] = s[i]; data[d + 3] = hasAlpha ? s[i + 3] : 255; }
    if (data[d + 3] !== 255) opaque = false; if (data[d + 3]) clear = false; };
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
    const d = ((o.top ? y : height - 1 - y) * width + (o.right ? width - 1 - x : x)) * 4;
    if (type !== 1) color(raw, i * size, d); else { const k = raw[i] - o.mapFirst, step = o.mapDepth + 7 >> 3; if (k < 0 || (k + 1) * step > o.mapSize || map + (k + 1) * step > b.length) return null; color(b, map + k * step, d); } }
  if (hasAlpha && !o.attr && clear) { for (let i = 3; i < data.length; i += 4) data[i] = 255; opaque = true; } // 透明度を使わない宣言で、値もすべて 0 のもの
  return { width, height, data, opaque };
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n >>> 0; });
function chunk(name, body) {
  const out = new Uint8Array(body.length + 12), v = new DataView(out.buffer); v.setUint32(0, body.length); for (let i = 0; i < 4; i++) out[4 + i] = name.charCodeAt(i); out.set(body, 8);
  let c = 0xffffffff; for (let i = 4; i < body.length + 8; i++) c = CRC[(c ^ out[i]) & 255] ^ c >>> 8; v.setUint32(body.length + 8, ~c >>> 0); return out;
}
export async function encodePng({ width, height, data, opaque }) {
  const n = opaque ? 3 : 4, stride = width * n, rows = new Uint8Array((stride + 1) * height); let prev = new Uint8Array(stride), row = new Uint8Array(stride); const up = new Uint8Array(stride), sub = new Uint8Array(stride);
  for (let y = 0; y < height; y++) { // 行ごとに、左との差と上との差のうち、小さくなる方を使う
    for (let x = 0, s = y * width * 4, d = 0; x < width; x++, s += 4) for (let k = 0; k < n; k++) row[d++] = data[s + k];
    let a = 0, b = 0; for (let i = 0; i < stride; i++) { const l = sub[i] = row[i] - (i < n ? 0 : row[i - n]), u = up[i] = row[i] - prev[i]; a += Math.abs(l << 24 >> 24); b += Math.abs(u << 24 >> 24); }
    const at = y * (stride + 1); rows[at] = a <= b ? 1 : 2; rows.set(a <= b ? sub : up, at + 1); [prev, row] = [row, prev];
  }
  const ihdr = new Uint8Array(13), v = new DataView(ihdr.buffer); v.setUint32(0, width); v.setUint32(4, height); ihdr[8] = 8; ihdr[9] = opaque ? 2 : 6;
  const idat = new Uint8Array(await new Response(new Blob([rows]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  return new Uint8Array(await new Blob([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array())]).arrayBuffer());
}
// 画像ファイルの中身 → VRM に入れられる PNG / JPEG。使えない形式なら null
export async function toImage(bytes) { if (imageMime(bytes)) return bytes; const t = decodeTga(bytes); return t && encodePng(t); }
