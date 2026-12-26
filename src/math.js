// 列優先 4x4 行列（glTF / WebGL と同じ並び）とクォータニオン [x,y,z,w]
import { msg } from './i18n.js';
export const ident = () => [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
export function mul(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
    o[c*4+r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3];
  return o;
}
export const mulAll = (...m) => m.reduce(mul);
export const translation = ([x, y, z]) => [1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1];
export const scaling = ([x, y, z]) => [x,0,0,0, 0,y,0,0, 0,0,z,0, 0,0,0,1];
export function invert(m) {
  const [a00,a01,a02,a03,a10,a11,a12,a13,a20,a21,a22,a23,a30,a31,a32,a33] = m;
  const b00=a00*a11-a01*a10, b01=a00*a12-a02*a10, b02=a00*a13-a03*a10, b03=a01*a12-a02*a11,
    b04=a01*a13-a03*a11, b05=a02*a13-a03*a12, b06=a20*a31-a21*a30, b07=a20*a32-a22*a30,
    b08=a20*a33-a23*a30, b09=a21*a32-a22*a31, b10=a21*a33-a23*a31, b11=a22*a33-a23*a32;
  const det = b00*b11-b01*b10+b02*b09+b03*b08-b04*b07+b05*b06;
  if (!det) throw new Error(msg('逆行列を計算できない変換が含まれています（スケール0の可能性）'));
  const d = 1/det;
  return [(a11*b11-a12*b10+a13*b09)*d,(a02*b10-a01*b11-a03*b09)*d,(a31*b05-a32*b04+a33*b03)*d,(a22*b04-a21*b05-a23*b03)*d,
    (a12*b08-a10*b11-a13*b07)*d,(a00*b11-a02*b08+a03*b07)*d,(a32*b02-a30*b05-a33*b01)*d,(a20*b05-a22*b02+a23*b01)*d,
    (a10*b10-a11*b08+a13*b06)*d,(a01*b08-a00*b10-a03*b06)*d,(a30*b04-a31*b02+a33*b00)*d,(a21*b02-a20*b04-a23*b00)*d,
    (a11*b07-a10*b09-a12*b06)*d,(a00*b09-a01*b07+a02*b06)*d,(a31*b01-a30*b03-a32*b00)*d,(a20*b03-a21*b01+a22*b00)*d];
}
export const det3 = m => m[0]*(m[5]*m[10]-m[6]*m[9]) - m[4]*(m[1]*m[10]-m[2]*m[9]) + m[8]*(m[1]*m[6]-m[2]*m[5]);
export const point = (m, [x, y, z]) => [m[0]*x+m[4]*y+m[8]*z+m[12], m[1]*x+m[5]*y+m[9]*z+m[13], m[2]*x+m[6]*y+m[10]*z+m[14]];
export const dir = (m, [x, y, z]) => [m[0]*x+m[4]*y+m[8]*z, m[1]*x+m[5]*y+m[9]*z, m[2]*x+m[6]*y+m[10]*z];
export const position = m => [m[12], m[13], m[14]];
export const sub = (a, b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
export const dot = (a, b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
export const norm = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
export const qnorm = q => { const l = Math.hypot(...q) || 1; return q.map(v => v / l); };
export const qmul = ([ax,ay,az,aw], [bx,by,bz,bw]) => [aw*bx+ax*bw+ay*bz-az*by, aw*by-ax*bz+ay*bw+az*bx, aw*bz+ax*by-ay*bx+az*bw, aw*bw-ax*bx-ay*by-az*bz];
export const qinv = ([x, y, z, w]) => [-x, -y, -z, w];
export function qmat([x, y, z, w]) {
  return [1-2*(y*y+z*z),2*(x*y+z*w),2*(x*z-y*w),0, 2*(x*y-z*w),1-2*(x*x+z*z),2*(y*z+x*w),0, 2*(x*z+y*w),2*(y*z-x*w),1-2*(x*x+y*y),0, 0,0,0,1];
}
// 回転行列の3軸を直交化してからクォータニオン化する（スケールと鏡映は捨てる）
export function matQuat(m) {
  const x = norm([m[0], m[1], m[2]]); let y = [m[4], m[5], m[6]];
  const d = dot(x, y); y = norm(y.map((v, i) => v - d * x[i])); const z = cross(x, y);
  const [a,b,c, e,f,g, h,i,j] = [...x, ...y, ...z], t = a + f + j;
  if (t > 0) { const s = Math.sqrt(t+1)*2; return qnorm([(g-i)/s, (h-c)/s, (b-e)/s, s/4]); }
  if (a > f && a > j) { const s = Math.sqrt(1+a-f-j)*2; return qnorm([s/4, (b+e)/s, (h+c)/s, (g-i)/s]); }
  if (f > j) { const s = Math.sqrt(1+f-a-j)*2; return qnorm([(b+e)/s, s/4, (g+i)/s, (h-c)/s]); }
  const s = Math.sqrt(1+j-a-f)*2; return qnorm([(h+c)/s, (g+i)/s, s/4, (b-e)/s]);
}
export function qbetween(a, b) {
  a = norm(a); b = norm(b); const d = dot(a, b);
  if (d < -0.999999) { const ax = norm(cross(Math.abs(a[0]) < 0.9 ? [1,0,0] : [0,1,0], a)); return [...ax, 0]; }
  return qnorm([...cross(a, b), 1 + d]);
}
export const trs = (t = [0,0,0], r = [0,0,0,1], s = [1,1,1]) => mulAll(translation(t), qmat(r), scaling(s));
export const nodeMatrix = n => n.matrix ? [...n.matrix] : trs(n.translation, n.rotation, n.scale);
