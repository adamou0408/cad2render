import type { Door, Project, Rect, Win } from './types';
import { bottom, bounds, isHorizontal, overlap, right } from './geometry';

/** 給 SnapAero 室內氣流模擬的資料（snapaero-indoor 第 1 版）。公尺、y 向上、地板 y = 0，x 往東、z 往南。改欄位要先和 SnapAero 對過。 */
export type V3 = [number, number, number];
export interface Box { min: V3; max: V3 }
/** pane 是窗玻璃或關上的門片，不管開關都會附上 */
export type PartKind = 'floor' | 'ceiling' | 'wall' | 'column' | 'shaft' | 'pane';
export interface Part extends Box { part: PartKind; id: string; color: string; glass?: boolean }
export interface Opening {
  id: string; name: string; type: 'window' | 'door';
  /** 氣流穿過的方向 */
  axis: 'x' | 'z';
  /** 穿過整面牆厚的洞 */
  box: Box;
  /** 打開時變成空氣的範圍：橫拉窗只有一半，門是全部 */
  clear: Box;
  open: boolean;
  /** 沿 axis 由小到大兩側的空間；null 代表室外或公共區 */
  between: [string | null, string | null];
}
export interface IndoorMeta {
  format: 'snapaero-indoor'; version: 1; name: string; height: number; bounds: Box;
  rooms: { id: string; name: string; kind: string; outdoor: boolean; boxes: Box[] }[];
  openings: Opening[];
  columns: ({ id: string } & Box)[];
}

/** 門洞高度，和 3D 畫面一致 */
export const DOOR_HEAD = 210;
/** 模擬的格子是 10 公分，比這薄的牆會漏風 */
const MIN_WALL = 10;
const SLAB = 15;
const m = (v: number) => Math.round(v * 10) / 1000;
const isOut = (kind: string) => kind === 'balcony' || kind === 'acdeck';
const grow = (r: Rect, n: number): Rect => ({ x: r.x - n, y: r.y - n, w: r.w + 2 * n, d: r.d + 2 * n });
const box = (r: Rect, z0: number, z1: number): Box => ({ min: [m(r.x), m(z0), m(r.y)], max: [m(right(r)), m(z1), m(bottom(r))] });
/** 太薄的牆（和牆上的洞）往兩側加厚 */
const thick = (r: Rect): Rect => {
  const hz = isHorizontal(r), add = Math.max(0, MIN_WALL - (hz ? r.d : r.w)) / 2;
  return hz ? { ...r, y: r.y - add, d: r.d + 2 * add } : { ...r, x: r.x - add, w: r.w + 2 * add };
};

interface Hole { r: Rect; z0: number; z1: number; id: string; win?: Win; door?: Door }
const holesOf = (p: Project): Hole[] => [
  ...p.shell.windows.map(w => ({ r: w as Rect, z0: w.sill, z1: Math.min(w.head, p.shell.height), id: w.id, win: w })),
  ...p.draft.doors.map(d => ({ r: d as Rect, z0: 0, z1: Math.min(DOOR_HEAD, p.shell.height), id: d.id, door: d })),
];

/** 牆、柱、樓板、天花板、玻璃與門片，全部是方塊。家具由 3D 場景另外提供。 */
export function shellParts(p: Project): Part[] {
  const H = p.shell.height, out: Part[] = [], holes = holesOf(p);
  const add = (part: PartKind, id: string, r: Rect, z0: number, z1: number, color: string, glass?: boolean) => { if (r.w > 0.5 && r.d > 0.5 && z1 - z0 > 0.5) out.push({ part, id, ...box(r, z0, z1), color, ...(glass ? { glass } : {}) }); };
  for (const w0 of p.shell.walls) {
    const w = thick(w0), hz = isHorizontal(w0), a0 = hz ? w.x : w.y, a1 = hz ? right(w) : bottom(w);
    const at = (s: number, e: number): Rect => (hz ? { x: s, y: w.y, w: e - s, d: w.d } : { x: w.x, y: s, w: w.w, d: e - s });
    let cur = a0;
    const cut = holes.filter(h => isHorizontal(h.r) === hz && overlap(h.r, w0)).map(h => ({ ...h, s: Math.max(a0, hz ? h.r.x : h.r.y), e: Math.min(a1, hz ? right(h.r) : bottom(h.r)) })).sort((i, j) => i.s - j.s);
    for (const h of cut) {
      add('wall', w0.id, at(cur, h.s), 0, H, '#f3efe8');
      add('wall', w0.id, at(h.s, h.e), 0, h.z0, '#f3efe8'); add('wall', w0.id, at(h.s, h.e), h.z1, H, '#f3efe8');
      cur = Math.max(cur, h.e);
    }
    add('wall', w0.id, at(cur, a1), 0, H, '#f3efe8');
  }
  p.shell.columns.forEach((c, i) => add('column', `column-${i + 1}`, c, 0, H, COLUMN));
  // 管道間也是實心的，不透風
  p.shell.shafts.forEach((c, i) => add('shaft', `shaft-${i + 1}`, c, 0, H, '#d9d6d0'));
  for (const h of holes) {
    const hz = isHorizontal(h.r), t = h.win ? 2 : 4, r: Rect = hz ? { ...h.r, y: h.r.y + h.r.d / 2 - t / 2, d: t } : { ...h.r, x: h.r.x + h.r.w / 2 - t / 2, w: t };
    add('pane', h.id, r, h.z0, h.z1, h.win ? '#cfe3ee' : '#c9a57e', !!h.win);
  }
  // 樓板與天花板往外多蓋一點，壓在牆頂上，不留縫
  for (const r of p.rooms) for (const q of r.rects) {
    const wet = ['bath', 'entry', 'balcony', 'acdeck'].includes(r.kind);
    add('floor', r.id, grow(q, MIN_WALL), -SLAB, 0, r.kind === 'bath' ? '#b4b2ae' : wet ? '#dcd8d1' : '#d2b48c');
    if (!isOut(r.kind)) add('ceiling', r.id, grow(q, MIN_WALL), H, H + SLAB, '#f7f5f1');
  }
  for (const w of [...p.shell.walls.map(thick), ...p.shell.columns]) { add('ceiling', 'top', w, H, H + SLAB, '#f7f5f1'); add('floor', 'base', w, -SLAB, 0, '#dcd8d1'); }
  return out;
}

/** 柱子用混凝土灰，和牆分得出來 */
export const COLUMN = '#8b9196';

/** 開口兩側各是哪個空間：[西或北側, 東或南側] */
function sides(p: Project, r: Rect) {
  const hz = isHorizontal(r), g = 25;
  const probe = (q: Rect) => p.rooms.map(room => ({ room, a: Math.max(0, ...room.rects.map(k => { const o = overlap(k, q); return o ? o.w * o.d : 0; })) })).filter(k => k.a > 0).sort((i, j) => j.a - i.a)[0]?.room;
  return hz ? [probe({ ...r, y: r.y - g, d: g }), probe({ ...r, y: bottom(r), d: g })] : [probe({ ...r, x: r.x - g, w: g }), probe({ ...r, x: right(r), w: g })];
}

/** 預設窗和室內門打開，大門關上 */
const isOpen = (p: Project, h: Hole) => p.airing?.[h.id] ?? !h.door?.entrance;

export function openingsOf(p: Project): Opening[] {
  const used = new Map<string, number>();
  return holesOf(p).map(h => {
    const [a, b] = sides(p, h.r), hz = isHorizontal(h.r), r = thick(h.r);
    let name = h.door?.name ?? '';
    if (h.win) { const base = `${(a && !isOut(a.kind) ? a : b)?.name ?? ''}窗`, n = (used.get(base) ?? 0) + 1; used.set(base, n); name = n > 1 ? `${base} ${n}` : base; }
    const half: Rect = !h.win ? r : hz ? { ...r, w: r.w / 2 } : { ...r, d: r.d / 2 };
    return { id: h.id, name, type: h.win ? 'window' : 'door', axis: hz ? 'z' : 'x', box: box(r, h.z0, h.z1), clear: box(half, h.z0, h.z1), open: isOpen(p, h), between: [a?.id ?? null, b?.id ?? null] } satisfies Opening;
  });
}

export function indoorMeta(p: Project): IndoorMeta {
  const H = p.shell.height, parts = shellParts(p).filter(q => ['wall', 'column', 'shaft', 'ceiling'].includes(q.part));
  const ext = (f: (...n: number[]) => number, k: 'min' | 'max') => [0, 1, 2].map(i => f(...parts.map(q => q[k][i]))) as V3;
  return {
    format: 'snapaero-indoor', version: 1, name: p.brief.name, height: m(H), bounds: { min: ext(Math.min, 'min'), max: ext(Math.max, 'max') },
    rooms: p.rooms.map(r => ({ id: r.id, name: r.name, kind: r.kind, outdoor: isOut(r.kind), boxes: r.rects.map(q => box(q, 0, H)) })),
    openings: openingsOf(p),
    columns: parts.filter(q => q.part === 'column').map(({ id, min, max }) => ({ id, min, max })),
  };
}

/** 門窗全關時，哪些房間還是通到戶外：代表牆沒有接好，模擬會從縫裡漏風 */
export function leakyRooms(p: Project): string[] {
  const inside = p.rooms.filter(r => !isOut(r.kind));
  if (!inside.length) return [];
  const S = 5, solid = [...p.shell.walls.map(thick), ...p.shell.columns, ...p.shell.shafts, ...holesOf(p).map(h => thick(h.r))];
  const b = grow(bounds([...solid, ...inside.flatMap(r => r.rects)]), 3 * S), nx = Math.ceil(b.w / S), ny = Math.ceil(b.d / S), g = new Uint8Array(nx * ny);
  const each = (r: Rect, f: (i: number) => void) => {
    for (let y = Math.max(0, Math.ceil((r.y - b.y) / S - 0.5)); y < ny && b.y + (y + 0.5) * S < bottom(r); y++)
      for (let x = Math.max(0, Math.ceil((r.x - b.x) / S - 0.5)); x < nx && b.x + (x + 0.5) * S < right(r); x++) f(x + nx * y);
  };
  solid.forEach(r => each(r, i => { g[i] = 1; }));
  const q = [0]; g[0] = 2;
  while (q.length) {
    const i = q.pop()!, x = i % nx, go = (j: number) => { if (!g[j]) { g[j] = 2; q.push(j); } };
    if (x > 0) go(i - 1); if (x < nx - 1) go(i + 1); if (i >= nx) go(i - nx); if (i < nx * (ny - 1)) go(i + nx);
  }
  return inside.filter(r => { let hit = false; r.rects.forEach(k => each(k, i => { if (g[i] === 2) hit = true; })); return hit; }).map(r => r.name);
}
