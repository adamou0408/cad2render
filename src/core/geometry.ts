import type { Door, Item, Layout, Rect, Room, Shell, Side } from './types';

export const PING = 3.305785;

export const right = (r: Rect) => r.x + r.w;
export const bottom = (r: Rect) => r.y + r.d;
export const round = (n: number, p = 1) => Math.round(n * 10 ** p) / 10 ** p;

export function overlap(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const w = Math.min(right(a), right(b)) - x, d = Math.min(bottom(a), bottom(b)) - y;
  return w > 0.05 && d > 0.05 ? { x, y, w, d } : null;
}

export const area = (r: Rect) => r.w * r.d;

/** ㎡ */
export const roomArea = (room: Room) => room.rects.reduce((s, r) => s + area(r), 0) / 10000;

export function bounds(rects: Rect[]): Rect {
  const x = Math.min(...rects.map(r => r.x)), y = Math.min(...rects.map(r => r.y));
  return { x, y, w: Math.max(...rects.map(right)) - x, d: Math.max(...rects.map(bottom)) - y };
}

/** 物件落在房間內的比例（房間矩形彼此不重疊） */
export function coverage(r: Rect, rects: Rect[]): number {
  const hit = rects.reduce((s, q) => { const o = overlap(r, q); return s + (o ? area(o) : 0); }, 0);
  return hit / area(r);
}

export function roomOf(r: Rect, rooms: Room[]): Room | undefined {
  let best: Room | undefined, most = 0;
  for (const room of rooms) {
    const c = coverage(r, room.rects);
    if (c > most) { most = c; best = room; }
  }
  return best;
}

export const doorWidth = (d: Door) => Math.max(d.w, d.d);
export const isHorizontal = (r: Rect) => r.w >= r.d;

/** 門片掃過的方形範圍，深度上限 max */
export function sweep(door: Door, side: Side = door.swing, max = Infinity): Rect {
  const s = doorWidth(door), dep = Math.min(s, max);
  switch (side) {
    case 'n': return { x: door.x, y: door.y - dep, w: s, d: dep };
    case 's': return { x: door.x, y: bottom(door), w: s, d: dep };
    case 'w': return { x: door.x - dep, y: door.y, w: dep, d: s };
    case 'e': return { x: right(door), y: door.y, w: dep, d: s };
  }
}

export const opposite: Record<Side, Side> = { n: 's', s: 'n', e: 'w', w: 'e' };

/** 某矩形往 side 方向、在 lane 寬度內，到第一個障礙的距離 */
export function clearance(r: Rect, side: Side, obstacles: Rect[], limit = 1000): number {
  let best = limit;
  const lane: Rect = side === 'n' ? { x: r.x, y: r.y - limit, w: r.w, d: limit }
    : side === 's' ? { x: r.x, y: bottom(r), w: r.w, d: limit }
    : side === 'w' ? { x: r.x - limit, y: r.y, w: limit, d: r.d }
    : { x: right(r), y: r.y, w: limit, d: r.d };
  for (const o of obstacles) {
    const hit = overlap(lane, o);
    if (!hit) continue;
    const gap = side === 'n' ? r.y - bottom(hit) : side === 's' ? hit.y - bottom(r)
      : side === 'w' ? r.x - right(hit) : hit.x - right(r);
    best = Math.min(best, Math.max(0, gap));
  }
  return best;
}

/** 牆扣掉門窗後的實心段（平面圖用） */
export function solidWalls(shell: Shell, doors: Door[]) {
  const holes: Rect[] = [...shell.windows, ...doors];
  const out: (Rect & { isNew?: boolean })[] = [];
  for (const wall of shell.walls) {
    const hz = isHorizontal(wall);
    const a0 = hz ? wall.x : wall.y, a1 = hz ? right(wall) : bottom(wall);
    const cuts = holes.filter(h => overlap(h, wall))
      .map(h => (hz ? [h.x, right(h)] : [h.y, bottom(h)]) as [number, number])
      .sort((p, q) => p[0] - q[0]);
    let cur = a0;
    const seg = (s: number, e: number) => {
      if (e - s > 0.5) out.push(hz ? { x: s, y: wall.y, w: e - s, d: wall.d, isNew: wall.isNew } : { x: wall.x, y: s, w: wall.w, d: e - s, isNew: wall.isNew });
    };
    for (const [s, e] of cuts) { seg(cur, s); cur = Math.max(cur, e); }
    seg(cur, a1);
  }
  return out;
}

/** 兩件物件在高度上是否也重疊 */
export const zOverlap = (a: Item, b: Item) => Math.min(a.top, b.top) - Math.max(a.z, b.z) > 0.5;

/** 物件面對的方向（背面的對側） */
export const facing = (i: Item): Side | undefined => (i.back ? opposite[i.back] : undefined);

/** 沿牆方向的長度，以及進深 */
export function faceSize(i: Item): { width: number; depth: number } {
  return i.back === 'e' || i.back === 'w' ? { width: i.d, depth: i.w } : { width: i.w, depth: i.d };
}

/** 只跟指定物件有關的指紋，用來判斷交付物是否過期 */
export function layoutHash(layout: Layout, deps: string[], extra: unknown = null): string {
  const all = deps.includes('*');
  const pick = {
    i: layout.items.filter(i => all || deps.includes(i.id)),
    d: layout.doors.filter(d => all || deps.includes(d.id)),
    s: layout.sections.filter(s => all || deps.includes(s.cabinet)),
  };
  const str = JSON.stringify(pick) + (extra ? JSON.stringify(extra) : '');
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
export const uid = (p = 'x') => p + Math.random().toString(36).slice(2, 9);
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** 圖上標示的尺寸：一般為寬×深；架高床與階梯為長×寬，架高床含階梯全長 */
export function sizeLabel(i: Item): string {
  if (i.model === 'round') return `ø${round(i.w)}`;
  const long = Math.max(i.w, i.d), short = Math.min(i.w, i.d);
  if (i.model === 'loft') return `${/全長 ([\d.]+)/.exec(i.note ?? '')?.[1] ?? round(long)}×${round(short)}`;
  if (i.model === 'steps') return `${round(long)}×${round(short)}`;
  const f = faceSize(i);
  return `${round(f.width)}×${round(f.depth)}`;
}
