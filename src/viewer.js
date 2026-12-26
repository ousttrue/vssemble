// 確認用の WebGL2 プレビュー。書き出すデータと同じ glTF を描画する（シェーディングは簡易トゥーン）
import { msg } from './i18n.js';
import * as M from './math.js';
import { posedWorlds } from './pose.js';
import { readAccessor } from './glb.js';
import { readLook } from './mtoon.js';
import { applyEffects } from './material-binds.js';
import { SpringSim, STEP, ease, turnAngle } from './spring-sim.js';
const VS = `#version 300 es
precision highp float; precision highp sampler2D;
layout(location=0) in vec3 p; layout(location=1) in vec3 n; layout(location=2) in vec2 uv; layout(location=3) in uvec4 j; layout(location=4) in vec4 w;
uniform mat4 VP, model; uniform sampler2D bones; uniform bool skinned; uniform vec4 uvst, uvW; uniform sampler2D widthTex; uniform int outline; uniform float width, aspect; out vec3 N, P; out vec2 T, U;
mat4 B(uint i){ int y=int(i); return mat4(texelFetch(bones,ivec2(0,y),0),texelFetch(bones,ivec2(1,y),0),texelFetch(bones,ivec2(2,y),0),texelFetch(bones,ivec2(3,y),0)); }
void main(){ mat4 m = skinned ? B(j.x)*w.x+B(j.y)*w.y+B(j.z)*w.z+B(j.w)*w.w : model; N=mat3(m)*n; T=uv*uvst.zw+uvst.xy; U=uv; vec4 q=m*vec4(p,1.); vec3 d=normalize(N);
 float w1=outline>0?width*textureLod(widthTex,uv*uvW.zw+uvW.xy,0.).g:0.; if(outline==1) q.xyz+=d*w1; P=q.xyz; gl_Position=VP*q; // 1 はメートル、2 は画面の高さに対する割合
 if(outline==2){ vec2 e=(mat3(VP)*d).xy*vec2(aspect,1.); gl_Position.xy+=e/max(length(e),1e-5)/vec2(aspect,1.)*2.*w1*gl_Position.w; } }`;
const FS = `#version 300 es
precision highp float; precision highp int; in vec3 N, P; in vec2 T, U; out vec4 o; uniform sampler2D tex, glowTex, matcapTex, rimTex, normalTex; uniform vec4 base, uvE, uvR, uvN; uniform vec3 eye, glow, matcap, rim, lineColor, shade; uniform float cutoff, rimPower, rimLift, lineMix, bump; uniform bool unlit, blend; uniform int outline;
vec3 lin(vec4 c){ return pow(c.rgb,vec3(2.2)); }
// 接線がないので、画面上の位置と UV の変化から求める。V は下向きなので、緑の符号を反転する
vec3 bumped(vec3 n){ vec2 uv=U*uvN.zw+uvN.xy; vec3 q0=dFdx(P), q1=dFdy(P); vec2 s=dFdx(uv), t=dFdy(uv); vec3 a=cross(q1,n), b=cross(n,q0), X=a*s.x+b*t.x, Y=a*s.y+b*t.y; float d=max(dot(X,X),dot(Y,Y));
 vec3 m=texture(normalTex,uv).xyz*2.-1.; m.xy*=vec2(bump,-bump)*(d>0.?inversesqrt(d):0.)*(gl_FrontFacing?1.:-1.); return normalize(X*m.x+Y*m.y+n*m.z); }
void main(){ vec4 t=texture(tex,T); float a=t.a*base.a; if(a<cutoff) discard; vec3 n=normalize(gl_FrontFacing||outline>0?N:-N); if(bump>0.&&outline==0&&!unlit) n=bumped(n);
 float l=unlit?1.:smoothstep(-.02,.06,dot(n,normalize(vec3(.35,.7,.8)))); vec3 c=lin(t)*mix(shade,base.rgb,l);
 if(!unlit){ vec3 V=normalize(eye-P), X=normalize(vec3(V.z,0.,-V.x)), Y=cross(V,X); vec3 r=matcap*lin(texture(matcapTex,vec2(dot(X,n),-dot(Y,n))*.495+.5));
  r+=rim*pow(clamp(1.-dot(n,V)+rimLift,0.,1.),max(rimPower,1e-5)); c+=r*lin(texture(rimTex,U*uvR.zw+uvR.xy))+glow*lin(texture(glowTex,U*uvE.zw+uvE.xy)); }
 if(outline>0) c=lineColor*mix(vec3(1.),c,lineMix); o=vec4(pow(clamp(c,0.,1.),vec3(1./2.2)), blend?a:1.); }`;
const LVS = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec3 c; uniform mat4 VP; out vec3 C; void main(){ C=c; gl_Position=VP*vec4(p,1.); gl_PointSize=7.; }`;
const LFS = `#version 300 es
precision mediump float; in vec3 C; out vec4 o; void main(){ o=vec4(C,1.); }`;

export class Viewer {
  constructor(canvas) {
    this.canvas = canvas; const gl = this.gl = canvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true });
    if (!gl) throw new Error(msg('このブラウザではWebGL2を利用できません'));
    const prog = (v, f) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; };
    this.mesh = prog(VS, FS); this.line = prog(LVS, LFS); this.u = new Proxy({}, { get: (c, k) => c[k] ??= gl.getUniformLocation(this.mesh, k) });
    gl.vertexAttribI4ui(3, 0, 0, 0, 0); // スキンのないメッシュ用。整数の属性は、既定値の型も合わせないと描画されない
    this.white = this.texture(new Uint8Array([255, 255, 255, 255])); this.lineBuf = gl.createBuffer(); this.lineVao = gl.createVertexArray();
    gl.bindVertexArray(this.lineVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf); for (const i of [0, 1]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 24, i * 12); }
    this.cam = { yaw: 0.35, pitch: 0.06, dist: 3, target: [0, 0.8, 0] }; this.prims = []; this.weights = []; this.effects = []; this.materials = []; this.rotations = new Map(); this.skeleton = false; this.highlight = -1; this.highlightTail = undefined; this.humanNodes = new Set(); this.springNodes = new Set(); this.shapes = false; this.guide = null;
    this.controls(); new ResizeObserver(() => this.draw()).observe(canvas);
  }
  texture(px) { const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, px); return t; }
  async load(doc, frame) {
    const token = this.token = {}, gl = this.gl, { json, bin } = doc, images = [];
    for (const im of json.images ?? []) {
      try {
        const v = json.bufferViews[im.bufferView], blob = im.uri ? new Blob([Uint8Array.from(atob(im.uri.split(',')[1]), c => c.charCodeAt(0))]) : new Blob([bin.slice(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength)], { type: im.mimeType });
        images.push(await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }));
      } catch { images.push(null); }
    }
    if (token !== this.token) return;
    for (const p of this.prims) { gl.deleteVertexArray(p.vao); p.buffers.forEach(b => gl.deleteBuffer(b)); } this.texs?.forEach(t => gl.deleteTexture(t)); this.skins?.forEach(s => gl.deleteTexture(s.tex));
    this.texs = images.map(im => { if (!im) return this.texture(new Uint8Array([255, 0, 255, 255])); const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); im.close(); return t; });
    this.skins = (json.skins ?? []).map(s => ({ joints: s.joints, ibm: s.inverseBindMatrices === undefined ? null : readAccessor(doc, s.inverseBindMatrices), tex: gl.createTexture() }));
    this.json = json; this.materials = json.materials ?? []; this.prims = []; if (this.swing) this.swing.sim = new SpringSim(json, this.swing.sim);
    json.nodes.forEach((n, node) => { if (n.mesh === undefined) return; for (const p of json.meshes[n.mesh].primitives) {
      if ((p.mode ?? 4) !== 4) continue;
      const A = p.attributes, P = readAccessor(doc, A.POSITION), vao = gl.createVertexArray(), buffers = []; gl.bindVertexArray(vao);
      const attr = (loc, data, w, int) => { const b = gl.createBuffer(); buffers.push(b); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(loc); int ? gl.vertexAttribIPointer(loc, w, gl.UNSIGNED_SHORT, 0, 0) : gl.vertexAttribPointer(loc, w, gl.FLOAT, false, 0, 0); return b; };
      const pb = attr(0, P, 3); attr(1, A.NORMAL !== undefined ? readAccessor(doc, A.NORMAL) : new Float32Array(P.length).fill(0.577), 3);
      if (A.TEXCOORD_0 !== undefined) attr(2, Float32Array.from(readAccessor(doc, A.TEXCOORD_0)), 2);
      const skinned = n.skin !== undefined && A.JOINTS_0 !== undefined; if (skinned) { attr(3, Uint16Array.from(readAccessor(doc, A.JOINTS_0)), 4, true); attr(4, Float32Array.from(readAccessor(doc, A.WEIGHTS_0)), 4); }
      const I = p.indices !== undefined ? Uint32Array.from(readAccessor(doc, p.indices)) : Uint32Array.from({ length: P.length / 3 }, (_, i) => i), ib = gl.createBuffer(); buffers.push(ib); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, I, gl.STATIC_DRAW);
      this.prims.push({ node, vao, buffers, pb, P, count: I.length, skin: skinned ? n.skin : -1, mat: {}, material: p.material, targets: p.targets, cache: new Map(), doc, initial: json.meshes[n.mesh].weights ?? [] });
    } });
    this.update(); if (frame) this.frame(); this.setWeights(this.weights, this.effects);
  }
  // 材質の数値だけが変わったとき、テクスチャを読み直さずに反映する
  setMaterials(json) { this.materials = json.materials ?? []; this.tint(); this.draw(); }
  tint() { const m = applyEffects(this.materials, this.effects); for (const p of this.prims) p.mat = m[p.material] ?? {}; } // 表情による素材の変化を当てる
  // list はモーフ、effects は素材の変化（material-binds.js の materialEffects）
  setWeights(list, effects = []) {
    this.weights = list; this.effects = effects; this.tint(); const gl = this.gl;
    for (const p of this.prims) {
      if (!p.targets) continue; const w = new Map(p.initial.map((v, i) => [i, v]).filter(x => x[1])); for (const b of list) if (b.node === p.node) w.set(b.index, (w.get(b.index) ?? 0) + b.weight);
      const out = p.P.slice(); for (const [i, v] of w) { if (!v || p.targets[i]?.POSITION === undefined) continue; if (!p.cache.has(i)) p.cache.set(i, readAccessor(p.doc, p.targets[i].POSITION)); const d = p.cache.get(i); for (let k = 0; k < d.length; k++) out[k] += d[k] * v; }
      gl.bindBuffer(gl.ARRAY_BUFFER, p.pb); gl.bufferData(gl.ARRAY_BUFFER, out, gl.DYNAMIC_DRAW);
    }
    this.draw();
  }
  // ノード → 追加する回転（pose.js の posedWorlds を参照）。書き出しには影響しない
  setRotations(map) { this.rotations = map; this.update(); this.draw(); }
  // 揺れの設定だけを差し替える（json は compose の結果。テクスチャは読み直さない）
  setSprings(json) { this.json = json; if (this.swing) this.swing.sim = new SpringSim(json, this.swing.sim); this.update(); this.draw(); }
  startSwing() {
    if (!this.json) return; const s = this.swing = { sim: new SpringSim(this.json), yaw: 0, time: 0, rest: 0, last: 0, end: null };
    const tick = now => {
      if (this.swing !== s) return;
      s.rest += s.last ? Math.min(0.1, (now - s.last) / 1000) : 0; s.last = now; const steps = Math.floor(s.rest / STEP + 1e-6); s.rest -= steps * STEP;
      for (let i = 0; i < steps; i++) { s.time += STEP; s.yaw = s.end ? s.end.yaw * (1 - ease((s.time - s.end.time) / 0.6)) : turnAngle(s.time); this.pose(STEP); }
      if (s.end && s.time - s.end.time > 2) this.cancelSwing(); else { if (steps) { this.upload(); this.draw(); } requestAnimationFrame(tick); }
    }; requestAnimationFrame(tick);
  }
  stopSwing() { const s = this.swing; if (s && !s.end) s.end = { time: s.time, yaw: s.yaw }; } // 正面に戻し、揺れが収まってから止める
  cancelSwing() { this.swing = null; this.update(); this.draw(); }
  update() { if (this.json) { this.pose(0); this.upload(); } }
  pose(dt) {
    const j = this.json, { sim, yaw = 0 } = this.swing ?? {}, root = [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], all = sim => posedWorlds(j, this.rotations, root, sim && ((i, m) => sim.apply(i, m, dt)));
    if (dt && sim?.colliders.length) sim.place(all());
    this.world = all(sim);
  }
  upload() {
    const gl = this.gl, w = this.world;
    for (const s of this.skins) { const d = new Float32Array(s.joints.length * 16); s.joints.forEach((n, i) => d.set(M.mul(w[n], s.ibm ? s.ibm.subarray(i * 16, i * 16 + 16) : M.ident()), i * 16)); gl.bindTexture(gl.TEXTURE_2D, s.tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 4, s.joints.length, 0, gl.RGBA, gl.FLOAT, d); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); }
  }
  frame(face) {
    let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (const p of this.prims) for (let i = 0; i < p.P.length; i += 3) { const q = p.skin < 0 ? M.point(this.world[p.node] ?? M.ident(), [p.P[i], p.P[i+1], p.P[i+2]]) : [p.P[i], p.P[i+1], p.P[i+2]]; for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); } }
    if (lo[0] > hi[0]) return; const c = lo.map((v, k) => (v + hi[k]) / 2), h = hi[1] - lo[1];
    const a = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
    this.cam = face && face[1] !== undefined ? { yaw: 0.15, pitch: 0.02, dist: h * 0.85, target: face } : { yaw: 0.35, pitch: 0.06, dist: Math.max(h, (hi[0] - lo[0]) / a) * 2.05, target: c }; this.draw();
  }
  controls() {
    const c = this.canvas, ptr = new Map(); let pinch = 0;
    c.addEventListener('pointerdown', e => { c.setPointerCapture(e.pointerId); ptr.set(e.pointerId, e); pinch = 0; });
    const up = e => { ptr.delete(e.pointerId); pinch = 0; }; c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('pointermove', e => {
      const o = ptr.get(e.pointerId); if (!o) return; const dx = e.clientX - o.clientX, dy = e.clientY - o.clientY; ptr.set(e.pointerId, e); const m = this.cam;
      if (ptr.size === 2) { const [a, b] = [...ptr.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); if (pinch) m.dist *= pinch / d; pinch = d; }
      if (ptr.size === 2 || e.buttons & 6 || e.shiftKey) { const s = m.dist * 0.6 / c.clientHeight / ptr.size, cy = Math.cos(m.yaw), sy = Math.sin(m.yaw); m.target = [m.target[0] - dx * s * cy, m.target[1] + dy * s, m.target[2] + dx * s * sy]; }
      else { m.yaw -= dx * 0.008; m.pitch = Math.max(-1.5, Math.min(1.5, m.pitch + dy * 0.008)); } this.draw();
    });
    c.addEventListener('contextmenu', e => e.preventDefault());
    c.addEventListener('wheel', e => { e.preventDefault(); this.cam.dist = Math.max(0.05, Math.min(100, this.cam.dist * Math.exp(e.deltaY * 0.001))); this.draw(); }, { passive: false });
    c.addEventListener('keydown', e => { const k = { ArrowLeft: ['yaw', -0.1], ArrowRight: ['yaw', 0.1], ArrowUp: ['pitch', 0.1], ArrowDown: ['pitch', -0.1] }[e.key]; if (k) { this.cam[k[0]] += k[1]; e.preventDefault(); this.draw(); } });
  }
  // 当たり判定の輪郭
  shapeLines() {
    const L = [], c = [0.85, 0.2, 0.55], N = 24, line = (a, b) => L.push(...a, ...c, ...b, ...c);
    for (const { node, shape } of this.json.extensions?.VRMC_springBone?.colliders ?? []) {
      const { offset, tail, radius: r } = shape.capsule ?? shape.sphere, m = this.world[node]; if (!m) continue;
      const a = M.point(m, offset), b = tail ? M.point(m, tail) : a, w = tail ? M.norm(M.sub(b, a)) : [0, 1, 0], u = M.norm(M.cross(w, Math.abs(w[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1])), v = M.cross(w, u);
      const ring = (o, x, y, from, to) => { let q; for (let i = 0; i <= N; i++) { const t = from + (to - from) * i / N, p = o.map((s, k) => s + r * (x[k] * Math.cos(t) + y[k] * Math.sin(t))); if (q) line(q, p); q = p; } };
      for (const o of tail ? [a, b] : [a]) ring(o, u, v, 0, Math.PI * 2);
      for (const x of [u, v]) { ring(b, x, w, 0, Math.PI); ring(a, x, w, Math.PI, Math.PI * 2); if (tail) for (const s of [r, -r]) line(a.map((p, k) => p + x[k] * s), b.map((p, k) => p + x[k] * s)); }
    }
    return L;
  }
  turn(yaw) { this.cam.yaw = yaw; this.cam.pitch = 0; this.draw(); } // 中心と拡大率は変えない
  // カーソルが指す、モデル空間の点。奥行きは origin とカメラの中間
  pointAt(e, origin) {
    const { yaw, pitch, dist, target } = this.cam, b = this.canvas.getBoundingClientRect(), t = Math.tan(0.28), x = ((e.clientX - b.left) / b.width * 2 - 1) * t * b.width / b.height, y = (1 - (e.clientY - b.top) / b.height * 2) * t;
    const f = [-Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)], r = [Math.cos(yaw), 0, -Math.sin(yaw)], u = M.cross(r, f), eye = target.map((v, k) => v - f[k] * dist), d = Math.max(0.01, M.dot(M.sub(origin, eye), f) / 2);
    return eye.map((v, k) => v + (f[k] + r[k] * x + u[k] * y) * d);
  }
  // 今の視点を正方形で撮る。ノードの線や当たり判定は写さない
  async capture(size, background) {
    const { skeleton, highlight, shapes, guide } = this, o = new OffscreenCanvas(size, size), x = o.getContext('2d'); Object.assign(this, { shot: size, skeleton: false, highlight: -1, shapes: false, guide: null });
    try { this.render(); x.fillStyle = background; x.fillRect(0, 0, size, size); x.drawImage(this.canvas, 0, 0); } finally { Object.assign(this, { shot: undefined, skeleton, highlight, shapes, guide }); this.render(); }
    return new Uint8Array(await (await o.convertToBlob({ type: 'image/png' })).arrayBuffer());
  }
  draw() { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.render(); }); }
  render() {
    const gl = this.gl, c = this.canvas, r = Math.min(devicePixelRatio || 1, 2), W = this.shot ?? Math.round(c.clientWidth * r), H = this.shot ?? Math.round(c.clientHeight * r); if (!W || !H) return; if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); if (!this.json) return;
    const { yaw, pitch, dist, target } = this.cam, f = 1 / Math.tan(0.28), n = dist / 50, z = dist * 20, proj = [f * H / W,0,0,0, 0,f,0,0, 0,0,(z+n)/(n-z),-1, 0,0,2*z*n/(n-z),0];
    const eye = [target[0] + dist * Math.sin(yaw) * Math.cos(pitch), target[1] + dist * Math.sin(pitch), target[2] + dist * Math.cos(yaw) * Math.cos(pitch)];
    const rot = M.mul(M.qmat([0, Math.sin(yaw/2), 0, Math.cos(yaw/2)]), M.qmat([-Math.sin(pitch/2), 0, 0, Math.cos(pitch/2)])), VP = M.mul(proj, M.invert(M.mul(M.translation(eye), rot)));
    gl.useProgram(this.mesh); gl.enable(gl.DEPTH_TEST); gl.uniformMatrix4fv(this.u.VP, false, VP); gl.uniform1i(this.u.tex, 0); gl.uniform1i(this.u.bones, 1); gl.uniform3fv(this.u.eye, eye); gl.uniform1f(this.u.aspect, W / H); ['glowTex', 'matcapTex', 'rimTex', 'widthTex', 'normalTex'].forEach((k, i) => gl.uniform1i(this.u[k], i + 2)); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    for (const p of [...this.prims].sort((a, b) => (a.mat.alphaMode === 'BLEND') - (b.mat.alphaMode === 'BLEND'))) {
      const m = p.mat, pbr = m.pbrMetallicRoughness ?? {}, mt = m.extensions?.VRMC_materials_mtoon, base = pbr.baseColorFactor ?? [1,1,1,1], t = pbr.baseColorTexture, blend = m.alphaMode === 'BLEND';
      const bind = (unit, t, uv) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t ? this.texs[this.json.textures[t.index]?.source] ?? this.white : this.white); const st = t?.extensions?.KHR_texture_transform; if (uv) gl.uniform4fv(this.u[uv], [...st?.offset ?? [0, 0], ...st?.scale ?? [1, 1]]); }, look = readLook(m);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, p.skin >= 0 ? this.skins[p.skin].tex : this.white); bind(0, t, 'uvst'); bind(2, m.emissiveTexture, 'uvE'); bind(3, mt?.matcapTexture); bind(4, mt?.rimMultiplyTexture, 'uvR'); bind(5, mt?.outlineWidthMultiplyTexture, 'uvW'); bind(6, m.normalTexture, 'uvN'); gl.uniform1f(this.u.bump, m.normalTexture ? m.normalTexture.scale ?? 1 : 0);
      gl.uniform3fv(this.u.glow, look.glowColor.map(v => v * look.glowStrength)); gl.uniform3fv(this.u.matcap, mt?.matcapTexture ? mt.matcapFactor ?? [1, 1, 1] : [0, 0, 0]); gl.uniform3fv(this.u.rim, look.rimColor); gl.uniform1f(this.u.rimPower, look.rimPower); gl.uniform1f(this.u.rimLift, look.rimLift); gl.uniform3fv(this.u.lineColor, look.outlineColor); gl.uniform1f(this.u.lineMix, look.outlineMix); gl.uniform1f(this.u.width, look.outlineWidth);
      gl.uniform1i(this.u.skinned, p.skin >= 0); gl.uniformMatrix4fv(this.u.model, false, this.world[p.node] ?? M.ident()); gl.uniform4fv(this.u.base, base); gl.uniform3fv(this.u.shade, mt ? mt.shadeColorFactor ?? [1, 1, 1] : base.slice(0, 3).map(v => v * 0.53)); gl.uniform1i(this.u.unlit, !mt && !!m.extensions?.KHR_materials_unlit); gl.uniform1i(this.u.blend, blend); gl.uniform1f(this.u.cutoff, m.alphaMode === 'MASK' ? m.alphaCutoff ?? 0.5 : -1);
      blend ? gl.enable(gl.BLEND) : gl.disable(gl.BLEND); gl.depthMask(!blend || !!mt?.transparentWithZWrite); gl.bindVertexArray(p.vao);
      const line = look.outlineWidth > 0 ? ['none', 'worldCoordinates', 'screenCoordinates'].indexOf(look.outlineMode) : 0; // 輪郭線は、法線の方向に膨らませた裏面。半透明の面が隠れないよう先に描く
      if (line) { gl.uniform1i(this.u.outline, line); gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT); gl.drawElements(gl.TRIANGLES, p.count, gl.UNSIGNED_INT, 0); gl.cullFace(gl.BACK); }
      gl.uniform1i(this.u.outline, 0); m.doubleSided ? gl.disable(gl.CULL_FACE) : gl.enable(gl.CULL_FACE); gl.drawElements(gl.TRIANGLES, p.count, gl.UNSIGNED_INT, 0);
    }
    gl.depthMask(true); gl.disable(gl.BLEND);
    if (this.skeleton || this.highlight >= 0 || this.shapes || this.guide) {
      const L = this.shapes ? this.shapeLines() : [], P = [], add = (a, i, c) => a.push(...M.position(this.world[i]), ...c), on = new Set([...this.humanNodes]);
      if (this.skeleton) this.json.nodes.forEach((x, i) => { if (!this.world[i] || x.mesh !== undefined) return; const c = this.springNodes.has(i) ? [0.95, 0.55, 0.1] : on.has(i) ? [0.05, 0.5, 0.52] : [0.62, 0.62, 0.66]; x.children?.forEach(k => { if (this.json.nodes[k].mesh === undefined) { add(L, i, c); add(L, k, c); } }); add(P, i, c); });
      // highlightTail は強調する線の終点。undefined なら子ノードすべて、null なら線を引かない
      const h = this.highlight; if (h >= 0 && this.world[h]) { const c = [0.93, 0.3, 0.12]; const t = this.highlightTail, ends = t === undefined ? this.json.nodes[h].children ?? [] : t === null ? [] : [t]; ends.forEach(k => { add(L, h, c); add(L, k, c); }); if (t >= 0 && this.world[t]) add(P, t, c); P.push(...M.position(this.world[h]), ...c); }
      gl.useProgram(this.line); gl.disable(gl.DEPTH_TEST); gl.uniformMatrix4fv(gl.getUniformLocation(this.line, 'VP'), false, VP); gl.bindVertexArray(this.lineVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
      for (const [d, mode] of [[L, gl.LINES], [P, gl.POINTS]]) if (d.length) { gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(d), gl.DYNAMIC_DRAW); gl.drawArrays(mode, 0, d.length / 6); }
      if (this.guide) for (const [d, mode] of [[this.guide.lines, gl.LINES], [this.guide.points, gl.POINTS]]) if (d.length) { // 線の太さは変えられないので、ずらして重ね、太く見せる
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(d), gl.DYNAMIC_DRAW); for (const [x, y] of mode === gl.LINES ? [[0, 0], [1, 0], [0, 1], [1, 1]] : [[0, 0]]) { gl.viewport(x, y, W, H); gl.drawArrays(mode, 0, d.length / 6); } gl.viewport(0, 0, W, H); }
    }
  }
}
