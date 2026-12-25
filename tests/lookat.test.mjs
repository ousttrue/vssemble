import test from 'node:test'; import assert from 'node:assert/strict';
import { aim, autoOffset, eyeAngles, eyeQuat, guide, toHead, toModel, lookAtOf, lookBinds, lookWeights } from '../src/lookat.js'; import * as M from '../src/math.js'; import { worldMatrices } from '../src/pose.js';

const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, `${a} != ${b}`)), range = (inputMaxValue, outputScale) => ({ inputMaxValue, outputScale });
const look = { rangeMapHorizontalInner: range(90, 9), rangeMapHorizontalOuter: range(45, 18), rangeMapVerticalDown: range(90, 10), rangeMapVerticalUp: range(90, 20) };
test('視線の基準点は、頭ボーンが回転していても両目の中点になる', () => {
  const s = Math.SQRT1_2, json = { scene: 0, scenes: [{ nodes: [0] }], nodes: [{ translation: [0, 1.5, 0], rotation: [s, 0, 0, s], children: [1, 2] }, { translation: [.03, .1, -.08] }, { translation: [-.03, .1, -.08] }] }, w = worldMatrices(json);
  for (const map of [{ head: 0, leftEye: 1, rightEye: 2 }, { head: 0 }]) { const o = lookAtOf(json, map, { type: 'bone', horizontal: 10, vertical: 10 }).offsetFromHeadBone; near(M.point(w[0], o), map.leftEye ? [0, 1.58, .1] : [0, 1.56, 0]); }
});
test('見る方向から、左右の目の角度を求める', () => {
  near(Object.values(aim([0, 0, 0], [1, -Math.SQRT2, 1])), [45, 45]);
  assert.deepEqual(eyeAngles(look, 45, 45), { leftEye: { yaw: 18, pitch: 5 }, rightEye: { yaw: 4.5, pitch: 5 } }); assert.deepEqual(eyeAngles(look, -90, -45), { leftEye: { yaw: -9, pitch: -10 }, rightEye: { yaw: -18, pitch: -10 } });
  const d = M.dir(M.qmat(eyeQuat({ yaw: 30, pitch: 20 })), [0, 0, 1]); near(Object.values(aim([0, 0, 0], d)), [30, 20]); // +yaw は左（+X）、+pitch は下
  assert.equal(eyeAngles({ ...look, rangeMapVerticalDown: range(0, 10) }, 0, 1).leftEye.pitch, 10); assert.equal(eyeAngles({ ...look, rangeMapVerticalUp: range(0, 10) }, 0, 0).leftEye.pitch + 0, 0);
});
test('見る方向から、視線の表情の強さを求める', () => {
  const l = { rangeMapHorizontalOuter: range(90, 1), rangeMapVerticalDown: range(60, 1), rangeMapVerticalUp: range(90, 3) }; assert.deepEqual(lookWeights(l, 45, 30), { lookLeft: .5, lookDown: .5 }); assert.deepEqual(lookWeights(l, -90, -90), { lookRight: 1, lookUp: 1 }); assert.deepEqual(lookWeights(l, 0, 0), {});
  const e = { lookLeft: { binds: [{ node: 0, index: 1, weight: .8 }] }, lookUp: { isBinary: true, binds: [{ node: 0, index: 2, weight: 1 }] } };
  assert.deepEqual(lookBinds(e, { lookLeft: .5, lookUp: .4, lookDown: 1 }).map(b => b.weight), [.4, 0]);
});
test('基準位置を画面の向きで動かし、方向の線を引く', () => {
  const s = Math.SQRT1_2, json = { scene: 0, scenes: [{ nodes: [0] }], nodes: [{ translation: [0, 1.5, 0], rotation: [s, 0, 0, s], children: [1, 2] }, { translation: [.03, .1, -.08] }, { translation: [-.03, .1, -.08] }] }, map = { head: 0, leftEye: 1, rightEye: 2 }, w = worldMatrices(json), at = { type: 'bone', horizontal: 10, vertical: 10, raw: { offset: [9, 9, 9], ranges: {} } };
  near(toModel(json, map, autoOffset(json, map)), [0, .08, .1]); const offset = toHead(json, map, [.01, .05, .12]); near(toModel(json, map, offset), [.01, .05, .12]); const l = lookAtOf(json, map, { ...at, offset }); assert.deepEqual(l.offsetFromHeadBone, offset);
  const g = guide(l, w, map, 90, 0, 1); near(g.lines.slice(0, 3), [.01, 1.55, .12]); near(g.lines.slice(6, 9), [1.01, 1.55, .12]); // 入力は真左
  const eye = g.lines.slice(48, 60), d = M.norm(M.sub(eye.slice(6, 9), eye.slice(0, 3))); near(eye.slice(0, 3), [.03, 1.58, .1]); near(Object.values(aim([0, 0, 0], d)), [10, 0]); // 目は 10° だけ
  assert.equal(guide({ ...l, type: 'expression' }, w, map, 90, 0, 1).lines.length, 48); assert.deepEqual(guide(l, w, {}, 0, 0, 1), { lines: [], points: [] });
});
test('最大になる入力と最大角度は、変えた項目だけを上書きする', () => {
  const json = { scene: 0, scenes: [{ nodes: [0] }], nodes: [{}] }, raw = { type: 'bone', horizontal: 12, vertical: 9, horizontalInput: 80, verticalInput: 60, ranges: { rangeMapHorizontalInner: range(70, 7), rangeMapHorizontalOuter: range(80, 12), rangeMapVerticalDown: range(60, 9), rangeMapVerticalUp: range(50, 8) } };
  const at = o => { const { offsetFromHeadBone, type, ...r } = lookAtOf(json, { head: 0 }, { ...raw, raw, ...o }); return Object.values(r).map(x => [x.inputMaxValue, x.outputScale]); };
  assert.deepEqual(at({}), [[70, 7], [80, 12], [60, 9], [50, 8]]); assert.deepEqual(at({ horizontalInput: 45 }), [[45, 7], [45, 12], [60, 9], [50, 8]]); assert.deepEqual(at({ vertical: 20 }), [[70, 7], [80, 12], [60, 20], [50, 20]]);
  assert.deepEqual(at({ type: 'expression', verticalInput: 30 }), [[80, 1], [80, 1], [30, 1], [30, 1]]);
  const l = lookAtOf(json, { head: 0 }, { type: 'bone', horizontal: 10, vertical: 10, horizontalInput: 45, verticalInput: 90 }); assert.equal(eyeAngles(l, 45, 0).leftEye.yaw, 10); assert.equal(eyeAngles(l, 90, 0).leftEye.yaw, 10);
});
test('同じ相手でも、基準位置を変えると Yaw / Pitch が変わる', () => {
  const target = [0, 1.5, 1]; assert.deepEqual(aim([0, 1.5, 0], target), { yaw: 0, pitch: 0 }); assert.ok(aim([0, 1.6, 0], target).pitch > 5); assert.ok(aim([0, 1.4, 0], target).pitch < -5); assert.ok(aim([.1, 1.5, 0], target).yaw < -5); assert.deepEqual(aim([1e-9, 1.5, 0], target), { yaw: 0, pitch: 0 });
});
