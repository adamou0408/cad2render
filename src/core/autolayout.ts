// 自動排配置：先決定「每間要放什麼」（方案），再由程式算出放得下的座標。
// 座標只由這裡計算，AI 最多只能決定方案內容，所以每個方案都能跑尺寸檢查。
import type { CabinetSection, Door, Item, ItemKind, Layout, Model, Project, Rect, Room, Side } from './types';
import { bannedItems, runChecks } from './checks';
import { lockedIds } from './edit';
import { area, bottom, bounds, clone, coverage, isHorizontal, opposite, overlap, right, roomArea, round, solidWalls, sweep, zOverlap } from './geometry';

export type Piece = 'bed' | 'wardrobe' | 'desk' | 'bookcase' | 'living' | 'dining' | 'kitchen' | 'shoe' | 'storage' | 'shower' | 'toilet' | 'basin' | 'washer';
export const PIECES: Record<Piece, string> = { bed: '床', wardrobe: '衣櫃', desk: '書桌', bookcase: '書櫃', living: '沙發與電視', dining: '餐桌椅', kitchen: '廚具與冰箱', shoe: '鞋櫃', storage: '收納高櫃', shower: '淋浴區', toilet: '馬桶', basin: '浴櫃', washer: '洗衣機' };
/** size：這件的寬度上限（公分）；餐桌是人數 */
export interface Want { piece: Piece; size?: number; min?: number; need?: boolean }
/** key：這個方案的賣點，排不進去就不用這個方案 */
export interface Program { title: string; why: string; key?: Piece; rooms: Record<string, Want[]> }
export interface Plan { title: string; why: string; layout: Layout; missing: string[]; lack: number; fails: number; warns: number; score: number }

const SIDES: Side[] = ['n', 'e', 's', 'w'];
const OAK = '#bf9468', OAKL = '#d2ac80', GREY = '#8e8c88', WHITE = '#f5f4f1';
const hzSide = (s: Side) => s === 'n' || s === 's';

/** 靠 side 牆、沿牆起點 u、寬 w、深 d 的矩形；at 是牆面位置，gap 是離牆距離 */
function against(side: Side, at: number, u: number, w: number, d: number, gap = 0): Rect {
  switch (side) {
    case 'n': return { x: u, y: at + gap, w, d };
    case 's': return { x: u, y: at - d - gap, w, d };
    case 'w': return { x: at + gap, y: u, w: d, d: w };
    case 'e': return { x: at - d - gap, y: u, w: d, d: w };
  }
}
/** 物件正面往外 depth 的範圍 */
function front(r: Rect, back: Side, depth: number): Rect {
  switch (back) {
    case 'n': return { x: r.x, y: bottom(r), w: r.w, d: depth };
    case 's': return { x: r.x, y: r.y - depth, w: r.w, d: depth };
    case 'w': return { x: right(r), y: r.y, w: depth, d: r.d };
    case 'e': return { x: r.x - depth, y: r.y, w: depth, d: r.d };
  }
}
const grow = (r: Rect, m: number): Rect => ({ x: r.x - m, y: r.y - m, w: r.w + 2 * m, d: r.d + 2 * m });
const mid = (r: Rect): [number, number] => [r.x + r.w / 2, r.y + r.d / 2];
const dist = (a: Rect, b: Rect) => Math.hypot(mid(a)[0] - mid(b)[0], mid(a)[1] - mid(b)[1]);
const plain = (r: Rect): Rect => ({ x: r.x, y: r.y, w: r.w, d: r.d });
const gapTo = (a: Rect, b: Rect) => Math.hypot(Math.max(0, a.x - right(b), b.x - right(a)), Math.max(0, a.y - bottom(b), b.y - bottom(a)));

/** 這間要兼做哪些用途：種類之外，名稱寫「客餐廚」也算 */
export function uses(r: Room): Set<Room['kind']> {
  const s = new Set<Room['kind']>([r.kind]);
  if (r.kind === 'living' || r.kind === 'dining' || r.kind === 'kitchen' || r.kind === 'entry') {
    if (/客/.test(r.name)) s.add('living');
    if (/餐/.test(r.name)) s.add('dining');
    if (/廚/.test(r.name)) s.add('kitchen');
    if (/玄/.test(r.name)) s.add('entry');
    if (/LDK/i.test(r.name)) { s.add('living'); s.add('dining'); s.add('kitchen'); }
  }
  return s;
}

// ── 方案：每間放什麼 ──

/** 從需求文字看出家裡幾個人吃飯；看不出來就用臥室數推 */
export function headcount(p: Pick<Project, 'brief' | 'rooms'>): number {
  const t = `${p.brief.family} ${p.brief.needs}`, zh: Record<string, number> = { 一: 1, 兩: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
  const m = /([一二兩三四五六\d])\s*(?:個人|人|口)/.exec(t);
  const n = m ? zh[m[1]] ?? Number(m[1]) : p.rooms.filter(r => r.kind === 'bedroom').length + 1;
  return Math.min(6, Math.max(2, n || 2));
}

export function defaultPrograms(p: Pick<Project, 'brief' | 'rooms' | 'constraints'>): Program[] {
  const beds = p.rooms.filter(r => r.kind === 'bedroom').sort((a, b) => Number(/主/.test(b.name)) - Number(/主/.test(a.name)) || roomArea(b) - roomArea(a));
  const seats = headcount(p) <= 2 ? 2 : headcount(p) <= 4 ? 4 : 6;
  const must = p.constraints.filter(c => c.active && c.type === 'must').map(c => c.subject).join(' ');
  const text = `${p.brief.needs} ${p.brief.family} ${must}`;
  const work = /書桌|工作|遠端|在家|念書|讀書|電腦/.test(text), books = /書櫃|藏書|很多書|書多/.test(text);
  const make = (title: string, why: string, mode: 'store' | 'open' | 'work'): Program => {
    const rooms: Record<string, Want[]> = {};
    for (const r of p.rooms) {
      const u = uses(r), w: Want[] = [];
      if (u.has('kitchen')) w.push({ piece: 'kitchen', size: mode === 'open' ? 210 : 270, need: true });
      if (u.has('living')) w.push({ piece: 'living', size: mode === 'open' ? 210 : 240, need: true });
      if (u.has('dining')) w.push({ piece: 'dining', size: seats, need: true });
      if (u.has('entry') || (u.has('living') && !p.rooms.some(q => uses(q).has('entry')))) w.push({ piece: 'shoe', size: mode === 'open' ? 80 : 120, need: true });
      if (r.kind === 'bedroom') {
        const n = beds.indexOf(r), kid = /小孩|兒童|孩/.test(r.name);
        w.push({ piece: 'bed', size: n === 0 ? (mode === 'store' ? 152 : 182) : kid || n > 1 || roomArea(r) < 8 ? 106 : 152, ...(n === 0 && roomArea(r) >= 7 ? { min: 152 } : {}), need: true });
        w.push({ piece: 'wardrobe', size: mode === 'store' ? 240 : mode === 'open' ? 150 : 180, need: true });
        if (n > 0 || mode === 'work' || work) w.push({ piece: 'desk', size: 120 });
        if (books && n > 0) w.push({ piece: 'bookcase', size: 80 });
      }
      if (r.kind === 'study') w.push({ piece: 'desk', size: 160, need: true }, { piece: 'bookcase', size: 160 });
      if (r.kind === 'bath') w.push({ piece: 'shower', need: true }, { piece: 'toilet', need: true }, { piece: 'basin', size: mode === 'open' ? 60 : 80, need: true });
      if (r.kind === 'balcony') w.push({ piece: 'washer' });
      if (mode === 'work' && u.has('living') && !p.rooms.some(q => q.kind === 'study')) w.push({ piece: 'desk', size: 140 });
      if (mode === 'store' && (u.has('living') || u.has('dining'))) w.push({ piece: 'storage', size: 180 });
      if (mode === 'work' && u.has('living')) w.push({ piece: 'storage', size: 100 });
      if (w.length) rooms[r.id] = w;
    }
    return { title, why, rooms, ...(mode === 'work' ? { key: 'desk' as Piece } : {}) };
  };
  return [
    make('收納多', '衣櫃和收納高櫃盡量做大，活動空間會小一點。', 'store'),
    make('空間寬', '家具挑小一號、櫃子少做，走動和視線比較開闊。', 'open'),
    make('能在家工作', '多排書桌的位置，收納量居中。', 'work'),
  ];
}

// ── 求解 ──

interface Cand { items: Item[]; zones: Rect[]; score: number; key: string }
interface State { items: Item[]; zones: Rect[]; score: number; missing: string[]; lack: number }
interface Ctx {
  p: Project; doors: Door[]; walls: Rect[]; keep: Rect[]; roomRects: Rect[]; wins: Project['shell']['windows']; reach: (items: Item[], zones: Rect[]) => boolean; heads: { x: number; y: number }[]; H: number; mode: 'open' | 'any';
}

const mk = (name: string, kind: ItemKind, model: Model, r: Rect, z: number, top: number, extra: Partial<Item> = {}): Item => ({ id: '', name, kind, model, x: round(r.x), y: round(r.y), w: round(r.w), d: round(r.d), z, top, ...extra });

/** 一段可以靠的牆面：side 是牆在房間的哪一側，at 是牆面座標，a–b 是沿牆範圍 */
interface Edge { side: Side; at: number; a: number; b: number }
function edges(room: Room): Edge[] {
  const out: Edge[] = [];
  for (const r of room.rects) out.push({ side: 'n', at: r.y, a: r.x, b: right(r) }, { side: 's', at: bottom(r), a: r.x, b: right(r) }, { side: 'w', at: r.x, a: r.y, b: bottom(r) }, { side: 'e', at: right(r), a: r.y, b: bottom(r) });
  // 同一直線上相連的牆面併成一段，跨矩形也能放長櫃
  const done: Edge[] = [];
  for (const e of out.sort((x, y) => x.side.localeCompare(y.side) || x.at - y.at || x.a - y.a)) {
    const l = done[done.length - 1];
    if (l && l.side === e.side && Math.abs(l.at - e.at) < 1 && e.a <= l.b + 1) l.b = Math.max(l.b, e.b); else done.push({ ...e });
  }
  return done;
}

/** 物件背後（往牆裡 6 公分）有多少比例是實牆 */
function backed(e: Edge, u: number, w: number, solid: Rect[]): number {
  return coverage(against(opposite[e.side], e.at, u, w, 6), solid);
}

/** 沿牆可放的起點：兩端、貼齊既有物件與門邊，再加每 20 公分一格 */
function starts(e: Edge, w: number, marks: Rect[]): number[] {
  const s = new Set<number>([e.a, e.b - w]), hz = hzSide(e.side);
  for (const m of marks) { const [a, b] = hz ? [m.x, right(m)] : [m.y, bottom(m)]; s.add(b); s.add(a - w); }
  for (let u = e.a + 20; u < e.b - w; u += 20) s.add(u);
  return [...s].filter(u => u >= e.a - 0.1 && u + w <= e.b + 0.1);
}

function fits(c: Cand, st: State, x: Ctx, room: Room): boolean {
  for (const i of c.items) {
    if (coverage(i, room.rects) < 0.995) return false;
    if (i.model === 'rug') continue;
    if (st.items.some(j => j.model !== 'rug' && zOverlap(i, j) && overlap(i, j))) return false;
    if (st.zones.some(z => overlap(z, i))) return false;
    if (i.z < 200 && x.keep.some(k => overlap(k, i))) return false;
    if (i.top > 100 && i.model !== 'tv' && i.model !== 'shower' && x.wins.some(w => i.top > w.sill + 5 && overlap(grow(w, 12), i) && !w.balcony)) return false;
  }
  for (const z of c.zones) {
    if (coverage(z, x.roomRects) < 0.985 || coverage(z, x.walls) > 0.015) return false;
    if (st.items.some(j => j.model !== 'rug' && j.z < 190 && overlap(z, j))) return false;
  }
  return true;
}

/** 灑水頭附近的高櫃要降到頂下 46 公分 */
function capTop(r: Rect, top: number, x: Ctx) {
  return x.heads.some(h => overlap(grow(r, 60), { x: h.x - 0.5, y: h.y - 0.5, w: 1, d: 1 })) ? Math.min(top, x.H - 46) : top;
}

function candidates(w: Want, st: State, x: Ctx, room: Room): Cand[] {
  const out: Cand[] = [], solid = x.walls, wins = x.wins, marks: Rect[] = [...st.items.filter(i => overlap(grow(i, 2), grow(room.rects[0], 0)) || coverage(i, room.rects) > 0.5), ...x.keep, ...wins];
  const E = edges(room), max = w.size ?? 999, H = x.H;
  const push = (items: Item[], zones: Rect[], score: number, key: string) => out.push({ items, zones, score, key });
  const sizes = (l: number[]) => { const k = l.filter(v => v <= max); return k.length ? k : [l[l.length - 1]]; };
  /** 貼到轉角或另一件家具加分；留下掃不到的窄縫扣分 */
  const snug = (e: Edge, u: number, wd: number, d: number) => {
    let s = 0;
    for (const end of [-1, 1]) {
      const probe = (n: number) => against(e.side, e.at, end < 0 ? u - n : u + wd, n, d);
      const blocked = (r: Rect) => coverage(r, x.roomRects) < 0.98 || st.items.some(i => i.model !== 'rug' && i.z < 100 && overlap(r, i));
      if (blocked(probe(3))) s += 6; else if (blocked(probe(40))) s -= 6;
    }
    return s;
  };
  const wallPieces = (list: number[], d: number, make: (r: Rect, e: Edge, wd: number, u: number) => { items: Item[]; zones: Rect[]; score: number } | null, need = 0.98) => {
    for (const wd of list) for (const e of E) for (const u of starts(e, wd, marks)) {
      if (backed(e, u, wd, solid) < need) continue;
      const r = against(e.side, e.at, u, wd, d), m = make(r, e, wd, u);
      if (m) push(m.items, m.zones, m.score + snug(e, u, wd, d), `${e.side}${Math.round(u / 30)}`);
    }
  };
  const nearWin = (r: Rect) => Math.min(400, ...wins.filter(v => coverage(grow(v, 14), room.rects) > 0.02).map(v => gapTo(r, v)));

  switch (w.piece) {
    case 'bed': {
      const door = x.doors.find(d => d.room === room.id);
      for (const wd of sizes([182, 152, 106]).filter(v => v >= (w.min ?? 0))) for (const e of E) for (const u of starts(e, wd, marks).concat(starts(e, wd + 60, marks), starts(e, wd + 60, marks).map(v => v + 60))) {
        if (u + wd > e.b + 0.1 || backed(e, u, wd, [...solid, ...wins]) < 0.98) continue;
        const r = against(e.side, e.at, u, wd, 188);
        const foot = front(r, e.side, 60), L = against(e.side, e.at, u - 60, 60, 188), R = against(e.side, e.at, u + wd, 60, 188);
        const free = (z: Rect) => coverage(z, room.rects) > 0.985 && !st.items.some(i => i.model !== 'rug' && i.z < 190 && overlap(z, i));
        const both = free(L) && free(R), head = wins.some(v => overlap(grow(v, 4), r) && hzSide(e.side) === isHorizontal(v));
        let s = wd * 0.12 + (wd > 110 ? (both ? 16 : -4) : both ? 0 : 5) - (head ? 10 : 0);
        if (door) { const [a, b] = hzSide(door.swing) ? [door.x, right(door)] : [door.y, bottom(door)], [c, d] = hzSide(door.swing) ? [r.x, right(r)] : [r.y, bottom(r)]; if (Math.min(b, d) - Math.max(a, c) > 5) s -= 14; }
        const bed = mk(wd > 110 ? '雙人床' : '單人床', 'furniture', 'bed', r, 0, 50, { back: e.side, color: GREY });
        for (const z of both && wd > 110 ? [[L, R], [L], [R]] : [[L], [R]]) push([bed], [foot, ...z], s - (both && wd > 110 && z.length < 2 ? 12 : 0) + snug(e, u, wd, 188) * 0.5, `${e.side}${Math.round(u / 40)}`);
      }
      break;
    }
    case 'wardrobe': case 'storage': case 'shoe': case 'bookcase': {
      const k = w.piece, D = k === 'wardrobe' ? 60 : k === 'storage' ? 45 : k === 'shoe' ? 38 : 32;
      const list = k === 'shoe' ? [120, 100, 80, 60] : k === 'bookcase' ? [160, 120, 80, 60] : k === 'storage' ? [180, 150, 120, 90, 60] : [240, 210, 180, 150, 120, 90];
      const main = x.doors.find(d => d.entrance), name = { wardrobe: '衣櫃', storage: '收納高櫃', shoe: '鞋櫃', bookcase: '書櫃' }[k];
      wallPieces(sizes(list), D, (r, e, wd) => {
        const deep = k === 'wardrobe' ? 75 : 65, full = k === 'wardrobe' || k === 'storage';
        const top = capTop(r, full ? H : k === 'shoe' ? Math.min(240, H) : 200, x);
        const near = k === 'shoe' && main ? -gapTo(r, main) * 0.12 : 0;
        const it = mk(name, 'cabinet', k === 'wardrobe' ? 'wardrobe' : k === 'bookcase' ? 'bookcase' : 'cabinet', r, 0, top, { back: e.side, color: k === 'wardrobe' ? OAK : OAKL, ...(full && top === H ? { toCeiling: true } : {}) });
        return { items: [it], zones: [front(r, e.side, deep)], score: wd * (x.mode === 'open' ? 0.06 : 0.16) + near };
      });
      break;
    }
    case 'desk':
      wallPieces(sizes([160, 140, 120, 100, 80]), 60, (r, e, wd, u) => {
        const c = against(e.side, e.at, u + wd / 2 - 22, 44, 44, 61), n = nearWin(r);
        return { items: [mk('書桌', 'furniture', 'desk', r, 0, 75, { back: e.side, color: OAKL }), mk('書桌椅', 'furniture', 'chair', c, 0, 85, { back: opposite[e.side], color: GREY })], zones: [front(r, e.side, 80)], score: wd * 0.06 + (n < 60 ? 10 : n < 150 ? 5 : 0) };
      });
      // 窗前也可以放書桌
      for (const wd of sizes([160, 140, 120, 100, 80])) for (const e of E) for (const u of starts(e, wd, marks)) {
        if (backed(e, u, wd, solid) >= 0.98 || backed(e, u, wd, [...solid, ...wins.filter(v => v.sill >= 75)]) < 0.98) continue;
        const r = against(e.side, e.at, u, wd, 60), c = against(e.side, e.at, u + wd / 2 - 22, 44, 44, 61);
        push([mk('書桌', 'furniture', 'desk', r, 0, 75, { back: e.side, color: OAKL }), mk('書桌椅', 'furniture', 'chair', c, 0, 85, { back: opposite[e.side], color: GREY })], [front(r, e.side, 80)], wd * 0.06 + 11 + snug(e, u, wd, 60), `${e.side}${Math.round(u / 30)}`);
      }
      break;
    case 'living': {
      for (const wd of sizes([240, 210, 180, 150])) for (const e of E) for (const u of starts(e, wd, marks)) {
        if (backed(e, u, wd, [...solid, ...wins.filter(v => v.sill >= 80)]) < 0.98) continue;
        const r = against(e.side, e.at, u, wd, 90);
        const sofa = mk('沙發', 'furniture', 'sofa', r, 0, 80, { back: e.side, color: GREY });
        // 對面的電視牆
        let tv = false;
        for (const f of E) {
          if (f.side !== opposite[e.side]) continue;
          const span = Math.abs(f.at - e.at), eye = span - 33;
          if (span < 240 || span > 680) continue;
          for (const [tw, inch, tl] of [[180, 65, 145], [150, 55, 123]] as const) {
            if (inch === 65 && eye < 270) continue;
            for (const off of [0, -30, 30]) {
              const v = u + wd / 2 - tw / 2 + off;
              if (v < f.a - 0.1 || v + tw > f.b + 0.1 || backed(f, v, tw, solid) < 0.98) continue;
              const stand = against(f.side, f.at, v, tw, 35), set = against(f.side, f.at, v + (tw - tl) / 2, tl, 3);
              const coffee = against(e.side, e.at, u + wd / 2 - 30, 60, 60, 130), inner = front(r, e.side, Math.min(300, span - 90 - 35));
              const its = [sofa, mk('電視櫃', 'furniture', 'box', stand, 0, 45, { back: f.side, color: OAKL }), mk(`${inch} 吋電視`, 'furniture', 'tv', set, 90, 90 + Math.round(tl * 0.57), { back: f.side, color: '#161616' })];
              if (span - 35 - 190 >= 50) its.push(mk('茶几', 'furniture', 'round', coffee, 0, 42, { color: OAK }));
              push(its, [inner], wd * 0.1 + 22 - Math.abs(off) * 0.1 - Math.max(0, span - 400) * 0.05 + snug(e, u, wd, 90) * 0.5, `${e.side}${Math.round(u / 40)}`);
              tv = true;
            }
          }
        }
        if (!tv) { const c = against(e.side, e.at, u + wd / 2 - 30, 60, 60, 130); push([sofa, mk('茶几', 'furniture', 'round', c, 0, 42, { color: OAK })], [front(r, e.side, 150)], wd * 0.08 + snug(e, u, wd, 90) * 0.5, `x${e.side}${Math.round(u / 40)}`); }
      }
      break;
    }
    case 'dining': {
      const near = st.items.find(i => i.model === 'counter');
      const opts = ([[6, 180, 85, 3], [4, 140, 80, 2], [4, 120, 75, 2], [2, 80, 75, 1]] as const).filter(o => o[0] <= max);
      for (const [n, L, W, per] of opts.length ? opts : [[2, 80, 75, 1] as const]) for (const hz of [true, false]) for (const q of room.rects) {
        const w0 = hz ? L : W, d0 = hz ? W : L, xs = new Set<number>(), ys = new Set<number>();
        const span = [Math.min(...room.rects.map(r => r.x)), Math.max(...room.rects.map(right)), Math.min(...room.rects.map(r => r.y)), Math.max(...room.rects.map(bottom))];
        for (const e of [q.x, right(q) - w0]) xs.add(e); for (const e of [q.y, bottom(q) - d0]) ys.add(e);
        for (let v = q.x + 20; v < right(q); v += 20) if (v + w0 <= span[1]) xs.add(v); for (let v = q.y + 20; v < bottom(q); v += 20) if (v + d0 <= span[3]) ys.add(v);
        for (const X of xs) for (const Y of ys) {
          const t: Rect = { x: X, y: Y, w: w0, d: d0 };
          if (coverage(t, room.rects) < 0.995) continue;
          const A: Side = hz ? 'n' : 'w', B = opposite[A], step = L / per, chairs: Item[] = [];
          for (const s of [A, B]) for (let k = 0; k < per; k++) {
            const o = step * (k + 0.5) - 22, at = s === 'n' ? { x: X + o, y: Y - 46 } : s === 's' ? { x: X + o, y: Y + d0 + 2 } : s === 'w' ? { x: X - 46, y: Y + o } : { x: X + w0 + 2, y: Y + o };
            chairs.push(mk('餐椅', 'furniture', 'chair', { ...at, w: 44, d: 44 }, 0, 85, { back: s, color: '#a9a6a0' }));
          }
          const zones = [front(t, B, 108), front(t, A, 108)];
          const ends = (hz ? [{ x: X - 3, y: Y, w: 3, d: d0 }, { x: X + w0, y: Y, w: 3, d: d0 }] : [{ x: X, y: Y - 3, w: w0, d: 3 }, { x: X, y: Y + d0, w: w0, d: 3 }]).filter(r => coverage(r, solid) > 0.9).length;
          push([mk(`餐桌（${n} 人）`, 'furniture', 'table', t, 0, 75, { color: OAKL }), ...chairs], zones, n * 4 + L * 0.04 + ends * 7 - (near ? Math.max(0, gapTo(t, near) - 90) * 0.05 : 0), `${hz}${Math.round(X / 60)},${Math.round(Y / 60)}`);
        }
      }
      break;
    }
    case 'kitchen': {
      for (const wd of sizes([270, 240, 210, 180, 150])) for (const e of E) for (const flip of [false, true]) for (const u of starts(e, wd + 66, marks)) {
        const cu = flip ? u + 66 : u, fu = flip ? u : u + wd;
        if (backed(e, cu, wd, [...solid, ...wins.filter(v => v.sill >= 90)]) < 0.98 || backed(e, fu, 66, solid) < 0.98) continue;
        const c = against(e.side, e.at, cu, wd, 60), f = against(e.side, e.at, fu, 65, 65), its = [mk('廚具（一字）', 'fixture', 'counter', c, 0, 86, { back: e.side, color: WHITE }), mk('冰箱', 'fixture', 'fridge', f, 0, 180, { back: e.side, color: '#d5d7d8' })];
        // 排油煙機放在離冰箱遠的那一端；有窗的那段不做吊櫃
        const hu = flip ? cu + wd - 75 : cu, uu = flip ? cu : cu + 75, hood = against(e.side, e.at, hu, 75, 45), up = against(e.side, e.at, uu, wd - 75, 35), top = capTop(up, Math.min(240, H), x);
        its.push(mk('排油煙機', 'fixture', 'hood', hood, 150, 190, { back: e.side, color: '#1a1a1a' }));
        if (!wins.some(v => overlap(grow(v, 6), up)) && top > 185) its.push(mk('吊櫃', 'cabinet', 'upper', up, 145, top, { back: e.side, color: WHITE }));
        const all: Rect = against(e.side, e.at, u, wd + 66, 65);
        push(its, [front(all, e.side, 95)], wd * 0.14 + snug(e, u, wd + 66, 60), `${e.side}${flip}${Math.round(u / 40)}`);
      }
      break;
    }
    case 'shower':
      for (const [a, b] of [[100, 90], [90, 90], [80, 80]]) for (const [ww, dd] of a === b ? [[a, b]] : [[a, b], [b, a]]) for (const q of room.rects) for (const X of [q.x, right(q) - ww]) for (const Y of [q.y, bottom(q) - dd]) {
        const r: Rect = { x: X, y: Y, w: ww, d: dd };
        const sides = SIDES.filter(s => coverage(front(r, opposite[s], 5), [...solid, ...wins]) > 0.95);
        if (sides.length < 2) continue;
        const door = x.doors.find(d => d.room === room.id), far = door ? Math.min(200, dist(r, door)) * 0.05 : 0;
        for (const s of SIDES.filter(v => !sides.includes(v))) for (const z of [0, 1].map(k => { const f = front(r, opposite[s], 55), v = hzSide(s); return v ? { ...f, x: k ? right(f) - 60 : f.x, w: 60 } : { ...f, y: k ? bottom(f) - 60 : f.y, d: 60 }; })) push([mk('淋浴區', 'fixture', 'shower', r, 0, 200, { color: '#8f8d89' })], [z], ww * 0.1 + far, `${ww}${dd}${Math.round(X / 20)},${Math.round(Y / 20)}`);
      }
      break;
    case 'toilet':
      for (const e of E) for (const u of starts(e, 74, marks)) {
        if (backed(e, u, 74, [...solid, ...wins.filter(v => v.sill >= 80)]) < 0.98) continue;
        const r = against(e.side, e.at, u + 14, 46, 70), z = against(e.side, e.at, u, 74, 125);
        const door = x.doors.find(d => d.room === room.id), straight = door && overlap(sweep(door, opposite[door.swing], 300), r) ? 4 : 0;
        push([mk('馬桶', 'fixture', 'toilet', r, 0, 75, { back: e.side, color: '#fafafa' })], [z], snug(e, u, 74, 70) - straight, `${e.side}${Math.round(u / 20)}`);
      }
      break;
    case 'basin':
      for (const wd of sizes([100, 80, 60, 50])) for (const e of E) for (const u of starts(e, wd, marks)) {
        const wall = backed(e, u, wd, solid) >= 0.98;
        if (!wall && backed(e, u, wd, [...solid, ...wins.filter(v => v.sill >= 85)]) < 0.98) continue;
        const r = against(e.side, e.at, u, wd, wd > 60 ? 50 : 45);
        push([mk('浴櫃', 'fixture', 'basin', r, 30, 85, { back: e.side, color: OAK })], [front(r, e.side, 60)], wd * 0.08 + (wall ? 5 : 0) + snug(e, u, wd, 50), `${e.side}${Math.round(u / 30)}`);
      }
      break;
    case 'washer':
      wallPieces([62], 62, (r, e) => ({ items: [mk('洗衣機', 'fixture', 'washer', r, 0, 100, { back: e.side, color: '#f2f2f0' })], zones: [front(r, e.side, 40)], score: 0 }), 0.9);
      break;
  }
  return out;
}

/** 走得到嗎：以 55 公分寬的人從大門走，家具擺好後每扇門和每個使用位置都要到得了 */
export function walkMap(p: Pick<Project, 'rooms' | 'shell'>, doors: Door[]) {
  const S = 5, N = 11, gates: Rect[] = [...doors.filter(d => !d.entrance), ...p.shell.windows.filter(w => w.balcony && p.rooms.some(q => q.rects.some(r => overlap(grow(w, 6), r))))];
  const open: Rect[] = [...p.rooms.filter(r => r.kind !== 'acdeck').flatMap(r => r.rects), ...gates];
  const x0 = Math.min(...open.map(r => r.x)), y0 = Math.min(...open.map(r => r.y));
  const W = Math.ceil((Math.max(...open.map(right)) - x0) / S), H = Math.ceil((Math.max(...open.map(bottom)) - y0) / S);
  const paint = (g: Uint8Array, r: Rect, v: number, grown = 0) => {
    const a = Math.max(0, Math.ceil((r.x - x0 - grown) / S - 0.5)), b = Math.min(W, Math.floor((right(r) - x0 + grown) / S + 0.5)), c = Math.max(0, Math.ceil((r.y - y0 - grown) / S - 0.5)), d = Math.min(H, Math.floor((bottom(r) - y0 + grown) / S + 0.5));
    for (let y = c; y < d; y++) g.fill(v, y * W + a, y * W + b);
  };
  const base = new Uint8Array(W * H).fill(1); for (const r of open) paint(base, r, 0);
  const sum = new Int32Array((W + 1) * (H + 1)), stamp = new Uint8Array(W * H), queue = new Int32Array(W * H);
  /** 回傳每個目標到不到得了 */
  return (items: Item[], targets: Rect[], from: Rect): boolean[] => {
    const g = base.slice();
    for (const i of items) if (i.model !== 'rug' && i.model !== 'chair' && i.z < 190 && i.top > 5 && !i.under) paint(g, i, 1);
    for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += g[y * W + x]; sum[(y + 1) * (W + 1) + x + 1] = sum[y * (W + 1) + x + 1] + row; } }
    const free = (x: number, y: number) => x >= 0 && y >= 0 && x + N <= W && y + N <= H && !(sum[(y + N) * (W + 1) + x + N] - sum[y * (W + 1) + x + N] - sum[(y + N) * (W + 1) + x] + sum[y * (W + 1) + x]);
    stamp.fill(0); let h = 0, t = 0;
    const add = (x: number, y: number) => { if (free(x, y) && !stamp[y * W + x]) { stamp[y * W + x] = 1; queue[t++] = y * W + x; } };
    const box = (r: Rect, m: number) => [Math.floor((r.x - x0 - m) / S) - N + 1, Math.ceil((right(r) - x0 + m) / S), Math.floor((r.y - y0 - m) / S) - N + 1, Math.ceil((bottom(r) - y0 + m) / S)];
    { const [a, b, c, d] = box(from, 25); for (let y = c; y < d; y++) for (let x = a; x < b; x++) add(x, y); }
    while (h < t) { const c = queue[h++], x = c % W, y = (c / W) | 0; add(x + 1, y); add(x - 1, y); add(x, y + 1); add(x, y - 1); }
    return targets.map(r => { const [a, b, c, d] = box(r, 0); for (let y = Math.max(0, c); y < Math.min(H, d); y++) for (let x = Math.max(0, a); x < Math.min(W, b); x++) if (stamp[y * W + x]) return true; return false; });
  };
}

/** 少了它有多嚴重 */
const WEIGHT: Partial<Record<Piece, number>> = { bed: 3, toilet: 3, shower: 3, kitchen: 3, living: 2, dining: 2, basin: 2 };
const MAIN: Model[] = ['bed', 'sofa', 'table', 'counter', 'desk', 'wardrobe'];
const ORDER: Piece[] = ['kitchen', 'shower', 'toilet', 'basin', 'bed', 'living', 'wardrobe', 'dining', 'shoe', 'desk', 'bookcase', 'storage', 'washer'];
const HAS: Record<Piece, Model[]> = { bed: ['bed', 'loft'], wardrobe: ['wardrobe'], desk: ['desk'], bookcase: ['bookcase'], living: ['sofa'], dining: ['table'], kitchen: ['counter'], shoe: [], storage: [], shower: ['shower'], toilet: ['toilet'], basin: ['basin'], washer: ['washer'] };

export interface Options { /** 保留目前所有家具，只補沒有的 */ keepAll?: boolean; count?: number }

/** 重排時留下的東西：鎖定的、衛浴廚具等固定設備 */
export function kept(p: Project, o: Options = {}): Item[] {
  const lock = lockedIds(p.constraints);
  return p.draft.items.filter(i => o.keepAll || lock.has(i.id) || i.kind === 'fixture' || (i.model === 'upper' && p.draft.items.some(j => j.model === 'counter' && overlap(i, j)))).filter((i, _, all) => !i.under || all.some(j => j.id === i.under));
}

/** 依一份方案排出整戶；回傳最好的幾個不同結果 */
export function solve(p: Project, prog: Program, o: Options = {}, avoid: Layout[] = []): State[] {
  const doors = p.draft.doors, base = kept(p, o), roomRects = p.rooms.flatMap(r => r.rects);
  const solid = [...solidWalls(p.shell, doors), ...p.shell.columns, ...p.shell.shafts];
  const keep: Rect[] = [
    ...doors.filter(d => d.type === 'swing' || d.type === 'sliding').flatMap(d => (isHorizontal(d) ? ['n', 's'] as Side[] : ['w', 'e'] as Side[]).map(s => { const z = sweep(d, s, s === d.swing && d.type === 'swing' ? Infinity : 80), hz = isHorizontal(d); return hz ? { ...z, x: z.x - 5, w: z.w + 10 } : { ...z, y: z.y - 5, d: z.d + 10 }; })),
    ...p.shell.windows.filter(w => w.balcony).map(w => (isHorizontal(w) ? { x: w.x + w.w * 0.1, y: w.y - 60, w: w.w * 0.8, d: w.d + 120 } : { x: w.x - 60, y: w.y + w.d * 0.1, w: w.w + 120, d: w.d * 0.8 })),
  ];
  // 走道本身和兩端出口前面要淨空，不能被外面的櫃子擋掉一截
  for (const r of p.rooms.filter(r => r.kind === 'hall').flatMap(r => r.rects)) keep.push(isHorizontal(r) ? { ...r, x: r.x - 70, w: r.w + 140 } : { ...r, y: r.y - 70, d: r.d + 140 });
  const entry = doors.find(d => d.entrance) ?? doors[0], walk = walkMap(p, doors);
  const from: Rect = entry ?? p.rooms[0].rects[0];
  const gates: Rect[] = [...doors.filter(d => d !== entry), ...p.shell.windows.filter(w => w.balcony)], ok0 = walk(base, gates, from);
  const must = gates.filter((_, k) => ok0[k]);
  const ctx: Ctx = { p, doors, walls: solid, keep, roomRects, wins: p.shell.windows, H: p.shell.height, mode: /寬|空/.test(prog.title) ? 'open' : 'any', heads: [...p.shell.sprinklers, ...(p.mep ?? []).filter(m => m.kind === 'sprinkler')], reach: (items, zones) => walk(items, [...must, ...zones], from).every(Boolean) };
  const forbid = p.constraints.filter(c => c.active && (c.type === 'ban' || c.type === 'later'));

  let states: State[] = [{ items: base, zones: [], score: 0, missing: [], lack: 0 }];
  // 公共區彼此相通，要一起考慮；關起門的房間各自獨立，前面留最好的兩種就好，搜尋才夠深
  const closed = (r: Room) => r.kind === 'bedroom' || r.kind === 'bath' || r.kind === 'study';
  const order = [...p.rooms].sort((a, b) => Number(closed(a)) - Number(closed(b)) || roomArea(b) - roomArea(a));
  for (const room of order) {
    const bath = room.kind === 'bath', near = gates.concat(entry && !gates.includes(entry) ? [entry] : []).filter(g => room.rects.some(r => overlap(grow(g, 6), r)));
    // 只留這個房間周圍的牆和窗，算起來快很多
    const zone = grow(bounds(room.rects), 30), close = (r: Rect) => !!overlap(r, zone);
    const x: Ctx = { ...ctx, walls: ctx.walls.filter(close).map(plain), keep: ctx.keep.filter(close).map(plain), wins: p.shell.windows.filter(close), roomRects: ctx.roomRects.filter(close).map(plain) };
    let reach = x.reach, local = false;
    if (closed(room)) {
      states = states.slice(0, 2);
      // 房間內部只要從自己的門走進來算就好，不必每次都走整戶
      const own = doors.filter(d => d.room === room.id && near.includes(d))[0];
      if (own) {
        local = true;
        const inside = walkMap({ rooms: [room], shell: p.shell }, near.filter(g => g !== own && doors.includes(g as Door)).concat(own) as Door[]), others = near.filter(g => g !== own && must.includes(g));
        const box = bounds(room.rects);
        reach = (items, zones) => inside(items.filter(i => overlap(i, box)), [...others, ...zones.filter(z => overlap(z, box))], own).every(Boolean);
      }
    }
    const wants = (prog.rooms[room.id] ?? []).filter(w => {
      const models = HAS[w.piece], inRoom = base.filter(i => coverage(i, room.rects) > 0.5);
      if (w.piece === 'shoe' && inRoom.some(i => /鞋/.test(i.name))) return false;
      return !inRoom.some(i => models.includes(i.model)) && !(w.piece === 'kitchen' && base.some(i => i.model === 'counter'));
    }).sort((a, b) => ORDER.indexOf(a.piece) - ORDER.indexOf(b.piece));
    for (const w of wants) {
      const next: State[] = [];
      for (const st of states) {
        const raw = candidates(w, st, x, room);
        // 前面的方案已經放在這裡的主要家具，換個位置比較好，才有得比較
        for (const q of raw) if (avoid.some(l => l.items.some(j => j.model === q.items[0].model && MAIN.includes(j.model) && j.back === q.items[0].back && dist(j, q.items[0]) < 60))) q.score -= 14;
        const c = raw.map(q => (forbid.length ? { ...q, items: q.items.filter(i => !forbid.some(b => bannedItems(b, [i], p.rooms).length)) } : q)).filter(q => q.items.length && q.items.some(i => HAS[w.piece].includes(i.model) || !HAS[w.piece].length));
        // 同一面牆同一位置只留最好的，讓後面有不同選擇
        const seen = new Map<string, number>(), good: Cand[] = [];
        for (const q of c.sort((a, b) => b.score - a.score)) { if ((seen.get(q.key) ?? 0) >= (bath ? 4 : 2) || !fits(q, st, x, room)) continue;
          // 房間小，走不進去的位置先剔掉，才不會把名額占光
          if (local && !reach([...st.items, ...q.items], [...st.zones, ...q.zones])) continue; seen.set(q.key, (seen.get(q.key) ?? 0) + 1); good.push(q); if (good.length >= (bath ? 90 : 16)) break; }
        for (const q of good) next.push({ items: [...st.items, ...q.items], zones: [...st.zones, ...q.zones], score: st.score + q.score, missing: st.missing, lack: st.lack });
        const banned = raw.length > 0 && !c.length;
        next.push({ ...st, score: st.score - (w.need ? 70 * (WEIGHT[w.piece] ?? 1) : w.piece === 'desk' ? 25 : 12), lack: st.lack + (w.need && !banned ? WEIGHT[w.piece] ?? 1 : 0), missing: w.need && !banned ? [...st.missing, `${room.name}的${PIECES[w.piece]}`] : st.missing });
      }
      next.sort((a, b) => b.score - a.score);
      const pass: State[] = [], shapes = new Map<string, number>();
      for (const s of next) {
        const added = s.items.slice(base.length), sig = added.filter(i => ['bed', 'sofa', 'counter', 'table', 'shower', 'toilet'].includes(i.model)).map(i => `${i.model}${i.back ?? ''}${i.model === 'bed' || i.model === 'shower' ? Math.min(i.w, i.d) : ''}${Math.round(i.x / 60)},${Math.round(i.y / 60)}`).join('|');
        if ((shapes.get(sig) ?? 0) > (bath ? 6 : 3) || !reach(s.items, s.zones)) continue;
        shapes.set(sig, (shapes.get(sig) ?? 0) + 1); pass.push(s); if (pass.length >= (bath ? 60 : 14)) break;
      }
      states = pass.length ? pass : states.map(s => ({ ...s, lack: s.lack + (w.need ? WEIGHT[w.piece] ?? 1 : 0), missing: w.need ? [...s.missing, `${room.name}的${PIECES[w.piece]}`] : s.missing }));
    }
  }
  return states;
}

const cabinetSections = (i: Item): CabinetSection[] => {
  if (i.kind !== 'cabinet' || i.model === 'upper') return [];
  const w = round(i.back === 'e' || i.back === 'w' ? i.d : i.w), s = (n: number, z0: number, z1: number, type: CabinetSection['type'], use: string): CabinetSection => ({ id: `${i.id}-${n}`, cabinet: i.id, u: 0, w, z0, z1, type, use });
  const lid = i.top > 262 ? 240 : i.top;
  const up = lid < i.top ? [s(9, lid, i.top, 'door', '換季、少用')] : [];
  if (i.model === 'wardrobe') return [s(1, 0, lid, 'hanging', '衣物'), ...up];
  if (i.model === 'bookcase') return [s(1, 0, i.top, 'shelf', '書')];
  if (/鞋/.test(i.name)) return [s(1, 0, 85, 'door', '鞋類'), s(2, 85, 110, 'open', '鑰匙'), s(3, 110, i.top, 'door', '鞋類')];
  return [s(1, 0, lid, 'door', '日用品、打掃用具'), ...up];
};

function finish(st: State, p: Project): Layout {
  const old = p.draft, used = new Set(old.items.map(i => i.id)), items = clone(st.items); let n = 0;
  for (const i of items) if (!i.id) { do n++; while (used.has(`a${n}`)); i.id = `a${n}`; }
  const ids = new Set(items.map(i => i.id));
  const sections = [...clone(old.sections).filter(s => ids.has(s.cabinet)), ...items.filter(i => !used.has(i.id)).flatMap(cabinetSections)];
  return { items, doors: clone(old.doors), sections };
}

/** 兩個結果差多少：主要家具換位置、換大小，或一邊有一邊沒有 */
export function difference(a: Layout, b: Layout): number {
  const big = (l: Layout) => l.items.filter(i => ['bed', 'sofa', 'table', 'counter', 'desk', 'wardrobe', 'cabinet'].includes(i.model)), B = big(b).slice();
  let n = 0;
  for (const i of big(a)) {
    const k = B.findIndex(j => j.model === i.model && dist(i, j) < 50);
    if (k < 0) { n++; continue; }
    if (Math.abs(area(B[k]) - area(i)) > area(i) * 0.15) n += 0.5;
    B.splice(k, 1);
  }
  return n + B.length;
}

/** 把放不下的房間裡的家具改小一號，選配的先拿掉 */
function shrink(prog: Program, p: Project, missing?: string[]): Program {
  const small: Partial<Record<Piece, number>> = { living: 180, dining: 4, kitchen: 180, wardrobe: 120, desk: 100, shoe: 80, basin: 60 };
  const rooms = { ...prog.rooms }, keyed = p.rooms.some(r => r.kind !== 'bedroom' && rooms[r.id]?.some(w => w.piece === prog.key));
  for (const r of p.rooms) {
    if (!rooms[r.id] || (missing && !missing.some(m => m.startsWith(`${r.name}的`)))) continue;
    rooms[r.id] = rooms[r.id].filter(w => w.need || (w.piece === prog.key && (r.kind !== 'bedroom' || !keyed))).map(w => ({ ...w, size: w.piece === 'bed' ? ((w.size ?? 182) > 152 ? 152 : (w.size ?? 152) > 106 && r.kind === 'bedroom' && roomArea(r) < 9 ? 106 : w.size) : small[w.piece] ? Math.min(w.size ?? 999, small[w.piece]!) : w.size }));
  }
  return { ...prog, rooms };
}

export class NoPlan extends Error {}

/** 排出 2～3 個有差異、而且沒有新增不合格項目的方案 */
export const autoPlans = (p: Project, programs?: Program[], o: Options = {}): Plan[] => [...planSteps(p, programs, o)].flatMap(q => q ?? []);

/** 同上，但每試完一個方向就交回一次，畫面才不會卡住；排不出來的方向給 null */
export function* planSteps(p: Project, programs: Program[] = defaultPrograms(p), o: Options = {}): Generator<Plan | null> {
  if (!p.rooms.length) throw new NoPlan('還沒有房間，先描圖');
  if (!p.draft.doors.length) throw new NoPlan('圖上還沒有門，先把門點出來，才能算動線');
  const count = o.count ?? 3, before = new Set(runChecks(p, { ...p.draft, items: kept(p, o) }).filter(c => c.status === 'fail').map(c => c.id));
  const out: Plan[] = [];
  for (const prog of programs) {
    if (out.length >= count) break;
    const run = (g: Program) => solve(p, g, o, out.map(q => q.layout)).map((st): Plan => {
      const layout = finish(st, p), c = runChecks(p, layout), fails = c.filter(k => k.status === 'fail' && !before.has(k.id)).length, warns = c.filter(k => k.status === 'warn').length;
      return { title: prog.title, why: prog.why, layout, missing: st.missing, lack: st.lack, fails, warns, score: st.score - warns * 3 };
    }).filter(q => !q.fails && q.layout.items.length > kept(p, o).length && (!prog.key || q.layout.items.some(i => HAS[prog.key!].includes(i.model))));
    const best = (l: Plan[]) => l.sort((a, b) => a.lack - b.lack || b.score - a.score);
    let list = best(run(prog));
    // 有必要的東西放不下：那幾間的家具改小一號再試一次
    if (!list.length || list[0].missing.length) list = best([...list, ...run(shrink(prog, p, list[0]?.missing))]);
    const pick = list.find(q => q.lack <= list[0].lack + 1 && out.every(k => difference(k.layout, q.layout) >= 2));
    if (pick) out.push(pick);
    yield pick ?? null;
  }
}
