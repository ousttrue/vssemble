import test from 'node:test'; import assert from 'node:assert/strict'; import zlib from 'node:zlib';
import { decodeTga, encodePng, toImage } from '../src/tga.js';

const tga = ({ type = 2, w = 2, h = 2, depth = 24, desc = 0, map = [], mapDepth = 0, id = [] }, body) => Uint8Array.from([id.length, map.length ? 1 : 0, type, 0, 0, map.length / ((mapDepth + 7 >> 3) || 1), 0, mapDepth, 0, 0, 0, 0, w, 0, h, 0, depth, desc, ...id, ...map, ...body]);
const px = t => Array.from({ length: t.width * t.height }, (_, i) => [...t.data.subarray(i * 4, i * 4 + 4)].join());
const R = [0, 0, 255], G = [0, 255, 0], B = [255, 0, 0], W = [255, 255, 255], r = '255,0,0,255', g = '0,255,0,255', b = '0,0,255,255', w = '255,255,255,255';
// PNG を読み戻す（フィルターは 1 と 2 だけ）
function readPng(p) { const v = new DataView(p.buffer, p.byteOffset); let at = 8, h, z = []; while (at < p.length) { const n = v.getUint32(at), k = String.fromCharCode(...p.subarray(at + 4, at + 8)), d = p.subarray(at + 8, at + 8 + n); assert.equal(v.getUint32(at + 8 + n), zlib.crc32(p.subarray(at + 4, at + 8 + n))); if (k === 'IHDR') h = { width: v.getUint32(at + 8), height: v.getUint32(at + 12), type: d[9] }; if (k === 'IDAT') z.push(d); at += n + 12; }
  const raw = zlib.inflateSync(Buffer.concat(z)), n = h.type === 2 ? 3 : 4, s = h.width * n, out = new Uint8Array(s * h.height); for (let y = 0; y < h.height; y++) for (let x = 0; x < s; x++) { const f = raw[y * (s + 1)]; out[y * s + x] = raw[y * (s + 1) + 1 + x] + (f === 1 ? x < n ? 0 : out[y * s + x - n] : y ? out[(y - 1) * s + x] : 0); } return { ...h, out }; }

test('TGA の画素の並びを、左上から始まる RGBA にそろえる', () => {
  const body = [R, G, B, W].flat();
  assert.deepEqual(px(decodeTga(tga({}, body))), [b, w, r, g]); assert.deepEqual(px(decodeTga(tga({ desc: 32 }, body))), [r, g, b, w]); assert.deepEqual(px(decodeTga(tga({ desc: 48, id: [1, 2, 3] }, body))), [g, r, w, b]);
});
test('TGA の圧縮、パレット、白黒、16 ビットを読む', () => {
  assert.deepEqual(px(decodeTga(tga({ type: 10, desc: 32 }, [0x80 | 2, ...R, 0, ...G]))), [r, r, r, g]);
  assert.deepEqual(px(decodeTga(tga({ type: 1, depth: 8, desc: 32, map: [...R, ...B], mapDepth: 24 }, [1, 0, 0, 1]))), [b, r, r, b]);
  assert.deepEqual(px(decodeTga(tga({ type: 3, depth: 8, desc: 32 }, [0, 9, 255, 0]))), ['0,0,0,255', '9,9,9,255', w, '0,0,0,255']);
  assert.deepEqual(px(decodeTga(tga({ depth: 16, desc: 32 }, [0, 0x7c, 0xe0, 3, 31, 0, 255, 127]))), [r, g, b, w]);
});
test('TGA の透明度を保ち、使っていない透明度は不透明にする', () => {
  const body = [1, 2, 3, 0, 4, 5, 6, 128, 7, 8, 9, 255, 1, 1, 1, 0], t = decodeTga(tga({ depth: 32, desc: 40 }, body)); assert.equal(t.opaque, false); assert.deepEqual(px(t), ['3,2,1,0', '6,5,4,128', '9,8,7,255', '1,1,1,0']);
  const o = decodeTga(tga({ depth: 32, desc: 32 }, body.map((v, i) => i % 4 === 3 ? 0 : v))); assert.equal(o.opaque, true); assert.equal(px(o)[0], '3,2,1,255');
});
test('TGA でないものと、途中で切れたものは断る', async () => {
  assert.equal(decodeTga(tga({}, [1, 2, 3])), null); assert.equal(decodeTga(tga({ type: 10 }, [0x83, 1])), null); assert.equal(decodeTga(tga({ type: 1, depth: 8, map: [...R], mapDepth: 24 }, [0, 0, 0, 5])), null);
  assert.equal(await toImage(new TextEncoder().encode('8BPS これは PSD のつもりのデータです')), null); assert.equal(await toImage(new Uint8Array(4)), null); const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47); assert.equal(await toImage(png), png);
});
test('PNG に変えても画素の値は変わらない', async () => {
  const width = 37, height = 23, data = Uint8Array.from({ length: width * height * 4 }, (_, i) => i * i * 7 + (i >> 5)); const p = readPng(await encodePng({ width, height, data, opaque: false })); assert.deepEqual([p.width, p.height, p.type], [width, height, 6]); assert.deepEqual(p.out, data);
  const q = readPng(await encodePng({ width, height, data, opaque: true })); assert.equal(q.type, 2); assert.deepEqual(q.out, data.filter((_, i) => i % 4 !== 3));
});
