import test from 'node:test'; import assert from 'node:assert/strict';
import { boneSpans } from '../src/bones.js';

// [名前, 親, 位置]。ノード名をそのままボーン名として割り当てる
function model(list, skip = []) {
  const json = { scene: 0, scenes: [{ nodes: [0] }], nodes: [] }, at = {}, map = {};
  for (const [name, parent, translation] of list) { at[name] = json.nodes.push({ name, translation }) - 1; if (parent) (json.nodes[at[parent]].children ??= []).push(at[name]); if (!/^x|End$/.test(name) && !skip.includes(name)) map[name] = at[name]; }
  const spans = boneSpans(json, map); return { at, json, map, get: n => { const s = spans.get(n); return s && [s.tail === null ? null : json.nodes[s.tail].name, s.tailBone, s.length === null ? null : +s.length.toFixed(4)]; } };
}
const BODY = [['hips', null, [0, 1, 0]], ['spine', 'hips', [0, .1, 0]], ['chest', 'spine', [0, .2, 0]], ['head', 'chest', [0, .3, 0]], ['xHair', 'head', [0, .1, 0]], ['leftUpperLeg', 'hips', [.1, 0, 0]],
  ['leftShoulder', 'chest', [.1, 0, 0]], ['leftUpperArm', 'leftShoulder', [.1, 0, 0]], ['xTwist', 'leftUpperArm', [.1, 0, 0]], ['leftLowerArm', 'xTwist', [.15, 0, 0]], ['leftHand', 'leftLowerArm', [.2, 0, 0]], ['leftIndexProximal', 'leftHand', [.08, 0, .06]], ['leftIndexDistal', 'leftIndexProximal', [.03, 0, 0]], ['xIndex4', 'leftIndexDistal', [.02, 0, 0]]];
test('tail は次のボーンの head にし、省略したボーンや間のノードは飛ばす', () => {
  const { get } = model(BODY); assert.deepEqual(get('hips'), ['spine', 'spine', .1]); assert.deepEqual(get('chest'), ['head', 'head', .3]); assert.deepEqual(get('leftUpperArm'), ['leftLowerArm', 'leftLowerArm', .25]);
  assert.deepEqual(get('leftHand'), ['leftIndexProximal', 'leftIndexProximal', .1]); assert.deepEqual(get('leftIndexProximal'), ['leftIndexDistal', 'leftIndexDistal', .03]); assert.equal(get('neck'), undefined);
});
test('末端は、末端用のノードがあるときだけ tail を持つ', () => {
  const { get } = model(BODY); assert.deepEqual(get('leftIndexDistal'), ['xIndex4', null, .02]); assert.deepEqual(get('head'), [null, null, null]); assert.deepEqual(get('leftUpperLeg'), [null, null, null]);
  assert.deepEqual(model([...BODY, ['HeadTop_End', 'head', [0, .2, 0]]]).get('head'), ['HeadTop_End', null, .2]);
});
test('同じノードや子孫でないノードを指す割り当ては tail にしない', () => {
  const { json, map } = model(BODY); assert.equal(boneSpans(json, { ...map, leftHand: map.leftLowerArm }).get('leftLowerArm').tail, null); assert.equal(boneSpans(json, { ...map, leftHand: map.leftUpperLeg }).get('leftLowerArm').tail, null);
});
test('長さは親のスケールを含めたメートル', () => {
  const { json, map } = model(BODY); json.nodes[0].scale = [2, 2, 2]; assert.ok(Math.abs(boneSpans(json, map).get('spine').length - .4) < 1e-9);
});
