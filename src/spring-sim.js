// プレビュー用の SpringBone 計算。VRMC_springBone 1.0 仕様の参照アルゴリズム（center は未対応）
import { parentMap } from './humanoid.js';
import { away } from './colliders.js';
import * as M from './math.js';

export const STEP = 1 / 60; // 慣性がフレーム単位で効くため、画面の更新頻度によらず一定の刻みで計算する

export class SpringSim {
  // old を渡すと、設定を変えても揺れの状態を引き継ぐ
  constructor(json, old) {
    const parent = parentMap(json); this.joints = new Map(); const ext = json.extensions?.VRMC_springBone;
    this.colliders = (ext?.colliders ?? []).map(({ node, shape }) => ({ node, ...(shape.capsule ?? shape.sphere) }));
    for (const { joints, colliderGroups = [] } of ext?.springs ?? []) for (let i = 0; i < joints.length - 1; i++) {
      const head = joints[i].node, tail = joints[i + 1].node; let m = M.ident(); for (let n = tail; n !== head; n = parent[n]) m = M.mul(M.nodeMatrix(json.nodes[n]), m);
      const prev = old?.joints.get(head); this.joints.set(head, { ...joints[i], hits: colliderGroups.flatMap(g => ext.colliderGroups[g].colliders.map(c => this.colliders[c])), offset: M.position(m), current: prev?.current, prev: prev?.prev });
    }
  }
  // コライダーを置く。world は揺れを加える前の行列（コライダーはボーンのノードに付くので、揺れの影響を受けない）
  place(world) { for (const c of this.colliders) { c.a = M.point(world[c.node], c.offset); c.b = c.tail && M.point(world[c.node], c.tail); } }
  // rest は「揺れた親のワールド行列 × 自身の初期姿勢」。揺れを加えたワールド行列を返す。親から順に呼ぶこと。dt が 0 なら時間を進めない
  apply(node, rest, dt) {
    const j = this.joints.get(node); if (!j) return rest;
    const head = M.position(rest), restTail = M.point(rest, j.offset), axis = M.sub(restTail, head), length = Math.hypot(...axis), dir = M.norm(axis);
    if (!j.current) j.current = j.prev = restTail;
    if (dt) {
      const next = j.current.map((v, k) => v + (v - j.prev[k]) * (1 - j.dragForce) + dt * (dir[k] * j.stiffness + j.gravityDir[k] * j.gravityPower)), fix = p => { const d = M.norm(M.sub(p, head)); return head.map((v, k) => v + d[k] * length); };
      let tail = fix(next); for (const c of j.hits) { if (!c.a) continue; const { d, distance } = away(tail, c.a, c.b), push = c.radius + j.hitRadius - distance; if (push > 0 && distance > 1e-9) tail = fix(tail.map((v, k) => v + d[k] / distance * push)); }
      j.prev = j.current; j.current = tail;
    }
    return M.mulAll(M.translation(head), M.qmat(M.qbetween(axis, M.sub(j.current, head))), M.translation(head.map(v => -v)), rest);
  }
}

// 左右に向きを変えては止まる動き（ラジアン）。止まっている間に、揺れの収まり方を確認できる
const ANGLE = 50 * Math.PI / 180, HOLD = 1.6, TURN = 0.6;
export const ease = p => { p = Math.max(0, Math.min(1, p)); return p * p * (3 - 2 * p); };
export function turnAngle(t) {
  const k = Math.floor(t / HOLD), to = k % 2 ? -ANGLE : ANGLE, from = k ? -to : 0;
  return from + (to - from) * ease((t - k * HOLD) / TURN);
}
