import type { Item, Layout, Project, Rect, Room } from './types';
import { bottom, bounds, overlap, right, roomOf, sizeLabel } from './geometry';

/** 1 單位 = 1 公尺；平面 (x, y) 對應 (x/100, z = y/100) */
export const M = (v: number) => v / 100;

export interface View { id: string; name: string; pos: [number, number, number]; target: [number, number, number]; cut: boolean; fov: number; room?: string }

export function makeViews(p: Project): View[] {
  const b = bounds(p.rooms.length ? p.rooms.flatMap(r => r.rects) : [{ x: 0, y: 0, w: 500, d: 500 }]);
  const cx = M(b.x + b.w / 2), cz = M(b.y + b.d / 2), span = M(Math.max(b.w, b.d));
  const out: View[] = [
    { id: 'bird', name: '鳥瞰', pos: [cx + span * 0.75, span * 1.2, cz + span * 1.05], target: [cx, 0, cz], cut: true, fov: 38 },
    { id: 'top', name: '俯視', pos: [cx, span * 1.75, cz + 0.01], target: [cx, 0, cz], cut: true, fov: 42 },
  ];
  for (const r of p.rooms) {
    if (r.kind === 'acdeck' || r.kind === 'balcony' || r.kind === 'hall') continue;
    const q = bounds(r.rects), x = M(q.x + q.w / 2), z = M(q.y + q.d / 2), s = M(Math.max(q.w, q.d));
    // 房間太小，人眼高度看不到全貌：用高角度剖切
    out.push({ id: r.id, name: r.name, pos: [x + s * 0.35, s * 1.55 + 0.6, z + s * 1.15], target: [x, 0.25, z - s * 0.05], cut: true, fov: 44, room: r.id });
    if (q.w >= 150 && q.d >= 200 && r.kind !== 'bath') out.push({ id: `${r.id}-eye`, name: `${r.name}（人眼）`, ...eyeView(p, r), cut: false, fov: 72, room: r.id });
  }
  return out;
}

/** 人眼高度 1.5 公尺：站在房間（或往外延伸的開放空間）較空的角落，看向對角 */
function eyeView(p: Project, r: Room): Pick<View, 'pos' | 'target'> {
  const q = bounds(r.rects), items = p.draft.items.filter(i => i.model !== 'rug' && i.top > 40);
  const pad = 32;
  const cand: [number, number][] = [];
  for (const fx of [0.12, 0.5, 0.88]) for (const fy of [0.08, 0.5, 0.92]) if (fx !== 0.5 || fy !== 0.5) cand.push([q.x + q.w * fx, q.y + q.d * fy]);
  // 開放空間可再往後退
  for (const k of [60, 120, 180]) cand.push([q.x + q.w * 0.6, bottom(q) + k], [q.x + q.w * 0.6, q.y - k]);
  let best = cand[0], score = -Infinity;
  const open = p.rooms.filter(o => o.id === r.id || (o.kind !== 'bedroom' && o.kind !== 'bath' && o.kind !== 'balcony' && o.kind !== 'acdeck' && r.kind !== 'bedroom')).flatMap(o => o.rects);
  for (const [x, y] of cand) {
    const me: Rect = { x: x - pad / 2, y: y - pad / 2, w: pad, d: pad };
    if (!open.some(o => x > o.x + 10 && x < right(o) - 10 && y > o.y + 10 && y < bottom(o) - 10)) continue;
    const block = items.some(i => overlap(i, me)) ? 400 : 0;
    const s = Math.hypot(x - (q.x + q.w / 2), y - (q.y + q.d / 2)) - block;
    if (s > score) { score = s; best = [x, y]; }
  }
  return { pos: [M(best[0]), 1.5, M(best[1])], target: [M(q.x + q.w / 2), 0.95, M(q.y + q.d / 2)] };
}

/** 物件在鏡頭的左邊、中間還是右邊（提示詞用） */
export function describeRoom(p: Project, layout: Layout, v: View): { left: string[]; mid: string[]; right: string[] } {
  const out = { left: [] as string[], mid: [] as string[], right: [] as string[] };
  const dx = v.target[0] - v.pos[0], dz = v.target[2] - v.pos[2], len = Math.hypot(dx, dz) || 1;
  const seen = new Map<string, { i: Item; n: number; side: 'left' | 'mid' | 'right' }>();
  for (const i of layout.items) {
    if (v.room && roomOf(i, p.rooms)?.id !== v.room) continue;
    const ox = M(i.x + i.w / 2) - v.pos[0], oz = M(i.y + i.d / 2) - v.pos[2];
    const side = (dx * oz - dz * ox) / len, ahead = (dx * ox + dz * oz) / len;
    if (ahead < 0.2 && !v.cut) continue;
    const a = side / Math.max(0.6, ahead), where = a < -0.13 ? 'left' : a > 0.13 ? 'right' : 'mid';
    const key = `${i.name}|${sizeLabel(i)}|${where}`, had = seen.get(key);
    if (had) had.n++; else seen.set(key, { i, n: 1, side: where });
  }
  for (const { i, n, side } of seen.values()) out[side].push(`${i.name}${n > 1 ? ` ${n} 件` : ''}（寬深 ${sizeLabel(i)}、高 ${Math.round(i.top)} 公分${i.toCeiling ? '、到頂' : ''}）`);
  return out;
}
