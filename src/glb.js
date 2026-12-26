// GLB コンテナの読み書きと、バイナリ領域の組み立て
import { msg } from './i18n.js';
const pad4 = n => (n + 3) & ~3;
export function parseGlb(buffer) {
  const dv = new DataView(buffer);
  if (buffer.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error(msg('GLBファイルとして認識できません'));
  if (dv.getUint32(4, true) !== 2) throw new Error(msg('glTF 2.0 以外のGLBには未対応です'));
  let json, bin = new Uint8Array(0);
  for (let p = 12; p + 8 <= buffer.byteLength;) {
    const len = dv.getUint32(p, true), type = dv.getUint32(p + 4, true); p += 8;
    if (p + len > buffer.byteLength) throw new Error(msg('GLBのチャンク長が不正です'));
    const c = new Uint8Array(buffer, p, len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(c));
    else if (type === 0x004e4942) bin = c.slice();
    p += pad4(len);
  }
  if (!json) throw new Error(msg('GLBにJSONチャンクがありません'));
  return { json, bin };
}
export function writeGlb({ json, bin }) {
  const j = new TextEncoder().encode(JSON.stringify(json)), jl = pad4(j.length), bl = pad4(bin.length);
  const out = new Uint8Array(12 + 8 + jl + 8 + bl), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, jl, true); dv.setUint32(16, 0x4e4f534a, true); out.fill(0x20, 20, 20 + jl); out.set(j, 20);
  dv.setUint32(20 + jl, bl, true); dv.setUint32(24 + jl, 0x004e4942, true); out.set(bin, 28 + jl);
  return out;
}
export class BinWriter {
  constructor(json, bin = new Uint8Array(0)) { this.json = json; this.parts = [bin]; this.size = bin.length; json.bufferViews ??= []; json.accessors ??= []; }
  view(arr, target) {
    const pad = pad4(this.size) - this.size; if (pad) { this.parts.push(new Uint8Array(pad)); this.size += pad; }
    const u = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    this.json.bufferViews.push({ buffer: 0, byteOffset: this.size, byteLength: u.length, ...(target && { target }) });
    this.parts.push(u); this.size += u.length; return this.json.bufferViews.length - 1;
  }
  accessor(arr, type, { target, minmax } = {}) {
    const comp = { Float32Array: 5126, Uint32Array: 5125, Uint16Array: 5123 }[arr.constructor.name];
    const w = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    const a = { bufferView: this.view(arr, target), componentType: comp, count: arr.length / w, type };
    if (minmax) Object.assign(a, bounds(arr, w));
    this.json.accessors.push(a); return this.json.accessors.length - 1;
  }
  // 変化のある頂点だけを格納する。indices は昇順であること
  sparseVec3(count, indices, values) {
    const a = { componentType: 5126, count, type: 'VEC3' };
    const b = bounds(values, 3); if (indices.length < count) for (let i = 0; i < 3; i++) { b.min[i] = Math.min(b.min[i], 0); b.max[i] = Math.max(b.max[i], 0); }
    Object.assign(a, b);
    if (indices.length) a.sparse = { count: indices.length, indices: { bufferView: this.view(count > 65535 ? new Uint32Array(indices) : new Uint16Array(indices)), componentType: count > 65535 ? 5125 : 5123 }, values: { bufferView: this.view(values) } };
    this.json.accessors.push(a); return this.json.accessors.length - 1;
  }
  finish() {
    const bin = new Uint8Array(pad4(this.size)); let p = 0; for (const x of this.parts) { bin.set(x, p); p += x.length; }
    this.json.buffers = [{ byteLength: bin.length }]; return { json: this.json, bin };
  }
}
function bounds(arr, w) {
  const min = Array(w).fill(arr.length ? Infinity : 0), max = Array(w).fill(arr.length ? -Infinity : 0);
  for (let i = 0; i < arr.length; i++) { const k = i % w; if (arr[i] < min[k]) min[k] = arr[i]; if (arr[i] > max[k]) max[k] = arr[i]; }
  return { min, max };
}
const COMP = { 5120: [Int8Array, 127], 5121: [Uint8Array, 255], 5122: [Int16Array, 32767], 5123: [Uint16Array, 65535], 5125: [Uint32Array, 1], 5126: [Float32Array, 1] };
export function readAccessor({ json, bin }, index) {
  const a = json.accessors[index], w = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type];
  const [T, scale] = COMP[a.componentType], size = T.BYTES_PER_ELEMENT, float = a.normalized || a.componentType === 5126;
  const out = float ? new Float32Array(a.count * w) : new T(a.count * w);
  const fetch = (view, offset, Type, width, n, put) => {
    const v = json.bufferViews[view], s = Type.BYTES_PER_ELEMENT, stride = v.byteStride || s * width, base = (v.byteOffset || 0) + (offset || 0);
    if (base + (n ? stride * (n - 1) + s * width : 0) > bin.length) throw new Error(msg('GLBのデータ範囲が不正です'));
    const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength), get = 'get' + Type.name.replace('Array', '');
    for (let i = 0; i < n; i++) for (let k = 0; k < width; k++) put(i, k, dv[get](base + i * stride + k * s, true));
  };
  const cv = v => a.normalized ? Math.max(v / scale, -1) : v;
  if (a.bufferView !== undefined) fetch(a.bufferView, a.byteOffset, T, w, a.count, (i, k, v) => { out[i * w + k] = cv(v); });
  if (a.sparse) {
    const idx = []; fetch(a.sparse.indices.bufferView, a.sparse.indices.byteOffset, COMP[a.sparse.indices.componentType][0], 1, a.sparse.count, (i, k, v) => idx.push(v));
    fetch(a.sparse.values.bufferView, a.sparse.values.byteOffset, T, w, a.sparse.count, (i, k, v) => { out[idx[i] * w + k] = cv(v); });
  }
  return out;
}
