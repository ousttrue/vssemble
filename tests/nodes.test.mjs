import test from 'node:test'; import assert from 'node:assert/strict';
import { listNodes } from '../src/nodes.js'; import { BinWriter } from '../src/glb.js';

function model() {
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 4] }], nodes: [{ name: 'Root', children: [1] }, { name: 'Hips', translation: [0, 1, 0], children: [2, 3] }, { name: 'Prop', mesh: 1, children: [5] }, { translation: [0, .5, 0] }, { name: 'Body', mesh: 0, skin: 0 }, { name: 'Tip' }], skins: [{ joints: [1, 3] }] }, w = new BinWriter(json);
  const a = { POSITION: w.accessor(new Float32Array(9), 'VEC3', { minmax: true }), JOINTS_0: w.accessor(new Uint16Array([0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0]), 'VEC4'), WEIGHTS_0: w.accessor(new Float32Array([.5, .5, 0, 0, .5, .5, 0, 0, 1, 0, 0, 0]), 'VEC4') };
  json.meshes = [{ primitives: [{ attributes: a }, { attributes: { ...a } }] }, { primitives: [{ attributes: { POSITION: a.POSITION } }] }]; return w.finish();
}
test('ノードを親子の順に並べ、位置とボーンの割り当てを付ける', () => {
  const list = listNodes(model(), { hips: 1 }); assert.deepEqual(list.map(b => [b.name, b.depth, b.parent, b.joint]), [['Root', 0, '', false], ['Hips', 1, 'Root', true], ['Prop', 2, 'Hips', false], ['Tip', 3, 'Prop', false], ['node_3', 2, 'Hips', true], ['Body', 0, '', false]]);
  assert.deepEqual(list.map(b => [b.bone !== '', b.mesh]), [[false, false], [true, false], [false, true], [false, false], [false, false], [false, true]]); assert.deepEqual(list[4].position, [0, 1.5, 0]);
});
test('ジョイントごとに、ウェイトのある頂点を重複なく数える', () => {
  const list = listNodes(model(), {}); assert.deepEqual(list.map(b => b.vertices), [0, 2, 0, 0, 2, 0]); assert.deepEqual(list[1].meshes, ['Body']);
});
test('スキンのないモデルでも一覧にできる', () => {
  const d = model(); delete d.json.skins; delete d.json.nodes[4].skin; assert.deepEqual(listNodes(d, {}).map(b => [b.joint, b.vertices]), Array(6).fill([false, 0]));
});
