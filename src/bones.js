// ボーンの head → tail と長さ。glTF のノードは点なので、tail は体の流れで次に来るボーンの head とする
import { BONES, parentMap } from './humanoid.js';
import { worldMatrices } from './pose.js';
import * as M from './math.js';

const SPINE = ['hips', 'spine', 'chest', 'upperChest', 'neck', 'head'], ARM = ['Shoulder', 'UpperArm', 'LowerArm', 'Hand'], LEG = ['UpperLeg', 'LowerLeg', 'Foot', 'Toes'], END = /(end|tip|nub|先)$/i;
// tail の候補。省略できるボーンがなければ、その次を使う
function nextBones(name) {
  const i = SPINE.indexOf(name); if (i >= 0) return SPINE.slice(i + 1);
  const [, side, part] = name.match(/^(left|right)(.+)$/) ?? []; if (!side) return [];
  if (part === 'Hand') return ['Middle', 'Ring', 'Index', 'Little'].map(f => `${side}${f}Proximal`); // 手は中指の付け根まで
  for (const c of [ARM, LEG]) if (c.includes(part)) return c.slice(c.indexOf(part) + 1, c.indexOf(part) + 2).map(p => side + p);
  const finger = part.match(/^(Thumb|Index|Middle|Ring|Little)/)?.[0]; if (!finger) return [];
  const own = BONES.filter(b => b.name.startsWith(side + finger)).map(b => b.name); return own.slice(own.indexOf(name) + 1);
}
// ボーン名 → { head, tail, tailBone, length }。head と tail はノードの番号、length はメートル。tail が決まらなければ tail と length は null
export function boneSpans(json, map) {
  const world = worldMatrices(json), parent = parentMap(json), used = new Set(Object.values(map)), out = new Map(), under = (i, a) => { while (i >= 0 && i !== a) i = parent[i]; return i === a; };
  for (const { name, finger } of BONES) {
    const head = map[name]; if (!world[head]) continue;
    const tailBone = nextBones(name).find(b => world[map[b]] && map[b] !== head && under(map[b], head)); let tail = map[tailBone];
    if (tail === undefined) { // 末端は、向きと長さを示すためのノードがあれば使う。髪などの子は tail とみなさない
      const kids = (json.nodes[head].children ?? []).filter(c => json.nodes[c].mesh === undefined && !used.has(c));
      tail = kids.find(c => END.test(json.nodes[c].name ?? '')) ?? (kids.length === 1 && (finger || name.endsWith('Toes')) ? kids[0] : null);
    }
    out.set(name, { head, tail, tailBone: tailBone ?? null, length: tail === null ? null : Math.hypot(...M.sub(M.position(world[tail]), M.position(world[head]))) });
  }
  return out;
}
