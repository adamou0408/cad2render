// 自動描圖：模型看圖回報牆、門窗、房間的大概位置（0–1000 的相對座標），
// 這裡負責驗證、貼齊圖上真正的線、換算成公分、對齊，並列出要人核對的地方。
import type { Door, Project, Rect, Room, RoomKind, Side } from './types';
import { area, bottom, bounds, isHorizontal, overlap, right, round, uid } from './geometry';

export interface Seg { x1: number; y1: number; x2: number; y2: number }
export interface TraceRead {
  walls: (Seg & { t: number })[]; windows: (Seg & { balcony: boolean })[];
  doors: (Seg & { swing: Side | ''; hinge: 'start' | 'end'; type: Door['type']; entrance: boolean })[];
  rooms: { name: string; kind: RoomKind; rects: Rect[] }[]; columns: Rect[]; dims: (Seg & { cm: number })[];
  slanted: boolean; unsure: string[];
}
/** 灰階圖，0 黑 255 白 */
export interface Gray { w: number; h: number; data: Uint8Array | Uint8ClampedArray }

const KINDS: RoomKind[] = ['living', 'dining', 'kitchen', 'entry', 'hall', 'bedroom', 'bath', 'study', 'balcony', 'acdeck'];
const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);
const num = (v: unknown) => { const n = Number(v); return v !== null && v !== '' && Number.isFinite(n) && n >= -5 && n <= 1005 ? Math.min(1000, Math.max(0, n)) : NaN; };
const seg = (o: Record<string, unknown>): Seg | null => { const [x1, y1, x2, y2] = [o.x1, o.y1, o.x2, o.y2].map(num); return [x1, y1, x2, y2].some(Number.isNaN) ? null : { x1, y1, x2, y2 }; };
const box = (v: unknown): Rect | null => { if (!Array.isArray(v) || v.length < 4) return null; const [x, y, w, d] = v.map(num); return [x, y, w, d].some(Number.isNaN) || w < 2 || d < 2 ? null : { x, y, w, d }; };

/** 模型回覆不可信：數字超出圖面、欄位不完整的一律丟掉 */
export function readTrace(v: unknown): TraceRead {
  const o = (v ?? {}) as Record<string, unknown>, unsure = (Array.isArray(o.unsure) ? o.unsure : []).map(s => String(s).slice(0, 120)).filter(Boolean).slice(0, 12);
  const walls = arr(o.walls).slice(0, 120).flatMap(w => { const s = seg(w); return s ? [{ ...s, t: Number(w.t) > 0 && Number(w.t) < 80 ? Number(w.t) : 0 }] : []; });
  return {
    walls,
    windows: arr(o.windows).slice(0, 40).flatMap(w => { const s = seg(w); return s ? [{ ...s, balcony: w.balcony === true }] : []; }),
    doors: arr(o.doors).slice(0, 40).flatMap(w => { const s = seg(w); return s ? [{ ...s, swing: (['n', 'e', 's', 'w'].includes(String(w.swing)) ? w.swing : '') as Side | '', hinge: w.hinge === 'end' ? 'end' as const : 'start' as const, type: (w.type === 'sliding' ? 'sliding' : 'swing') as Door['type'], entrance: w.entrance === true }] : []; }),
    rooms: arr(o.rooms).slice(0, 30).flatMap(r => { const rects = (Array.isArray(r.rects) ? r.rects : []).slice(0, 8).flatMap(b => box(b) ?? []); return rects.length ? [{ name: String(r.name ?? '').slice(0, 20) || '房間', kind: KINDS.includes(r.kind as RoomKind) ? r.kind as RoomKind : 'living', rects }] : []; }),
    columns: (Array.isArray(o.columns) ? o.columns : []).slice(0, 30).flatMap(b => box(b) ?? []),
    dims: arr(o.dims).slice(0, 40).flatMap(d => { const s = seg(d), cm = Number(d.cm); return s && cm >= 30 && cm <= 5000 ? [{ ...s, cm }] : []; }),
    slanted: o.slanted === true, unsure,
  };
}

const med = (l: number[]) => { const s = [...l].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };

/** 從標註的尺寸推比例（公分／像素）。跟大多數不合的標註不採用。 */
export function scaleFrom(dims: { px: number; cm: number }[]): { scale: number; used: number; odd: number } {
  const l = dims.filter(d => d.px > 8).map(d => d.cm / d.px);
  if (!l.length) return { scale: 0, used: 0, odd: 0 };
  const m = med(l), ok = dims.filter(d => d.px > 8 && Math.abs(d.cm / d.px / m - 1) < 0.06);
  // 長的標註比較準，用總長加權
  return { scale: ok.reduce((s, d) => s + d.cm, 0) / ok.reduce((s, d) => s + d.px, 0), used: ok.length, odd: l.length - ok.length };
}

/** 把一段牆貼到圖上真正的深色線：在垂直方向找最近的一條實心牆，或兩條平行線夾成的空心牆 */
export function snapWall(g: Gray, r: Rect, reach: number, maxT: number): Rect | null {
  const hz = r.w >= r.d, a0 = Math.round((hz ? r.x : r.y)), len = hz ? r.w : r.d, c = hz ? r.y + r.d / 2 : r.x + r.w / 2;
  const s0 = Math.round(a0 + len * 0.08), s1 = Math.round(a0 + len * 0.92), lo = Math.max(0, Math.floor(c - reach)), hi = Math.min((hz ? g.h : g.w) - 1, Math.ceil(c + reach));
  if (s1 - s0 < 6) return null;
  const dark: [number, number][] = [];
  for (let v = lo; v <= hi; v++) {
    let n = 0, all = 0;
    for (let u = s0; u <= s1; u++) { const k = hz ? v * g.w + u : u * g.w + v; if (u < 0 || u >= (hz ? g.w : g.h)) continue; all++; if (g.data[k] < 150) n++; }
    if (all && n / all > 0.45) { const l = dark[dark.length - 1]; if (l && v - l[1] <= 1) l[1] = v; else dark.push([v, v]); }
  }
  const cand: [number, number][] = [...dark.filter(d => d[1] - d[0] + 1 >= 3)];
  for (let i = 0; i + 1 < dark.length; i++) if (dark[i + 1][1] - dark[i][0] + 1 <= maxT && dark[i][1] - dark[i][0] < maxT / 3 && dark[i + 1][1] - dark[i + 1][0] < maxT / 3) cand.push([dark[i][0], dark[i + 1][1]]);
  const fit = cand.filter(d => d[1] - d[0] + 1 <= maxT * 1.3).sort((p, q) => Math.abs((p[0] + p[1]) / 2 - c) - Math.abs((q[0] + q[1]) / 2 - c))[0];
  if (!fit) return null;
  const t = fit[1] - fit[0] + 1;
  return hz ? { x: r.x, y: fit[0], w: r.w, d: t } : { x: fit[0], y: r.y, w: t, d: r.d };
}

/** 補上正確比例：描好的東西一起縮放 */
export function rescale(p: Project, k: number) {
  const f = (r: Rect) => { const x = Math.round(r.x * k), y = Math.round(r.y * k), w = Math.round(right(r) * k) - x, d = Math.round(bottom(r) * k) - y; r.x = x; r.y = y; r.w = Math.max(1, w); r.d = Math.max(1, d); };
  [...p.shell.walls, ...p.shell.windows, ...p.shell.columns, ...p.draft.doors, ...p.rooms.flatMap(r => r.rects)].forEach(f);
}

/** 描圖結果放進案子；原有的家具位置已經不對，一併清掉 */
export function applyTrace(p: Project, t: Traced) {
  p.base = t.base;
  Object.assign(p.shell, { walls: t.walls.map(w => ({ id: uid('w'), ...w })), windows: t.windows.map(w => ({ id: uid('win'), ...w, sill: w.balcony ? 0 : 90, head: Math.min(210, p.shell.height - 10) })), columns: t.columns, shafts: [], estimated: true });
  p.rooms = t.rooms;
  p.draft = { items: [], doors: t.doors, sections: [] };
  p.review = { at: '', done: false, notes: t.review.map(text => ({ text, ok: false })) };
}

/** 把開口的兩端貼到牆真正斷開的地方。wall、回傳值都是像素；找不到明顯的斷點就維持原位 */
export function snapGap(g: Gray, wall: Rect, a: number, b: number, reach: number): [number, number] {
  const hz = isHorizontal(wall), v0 = Math.round(hz ? wall.y : wall.x), v1 = Math.round(hz ? bottom(wall) : right(wall)), max = hz ? g.w : g.h;
  const ink = (u: number) => { let n = 0; for (let v = v0; v < v1; v++) if (g.data[hz ? v * g.w + u : u * g.w + v] < 150) n++; return n / Math.max(1, v1 - v0); };
  const from = Math.max(0, Math.round(hz ? wall.x : wall.y)), to = Math.min(max, Math.round(hz ? right(wall) : bottom(wall)));
  const all: number[] = []; for (let u = from; u < to; u++) all.push(ink(u));
  const full = med(all.filter(n => n > 0.08)), on = (u: number) => u < from || u >= to || all[u - from] > full * 0.5;
  if (!full) return [a, b];
  // 空心牆交接處中間也是空的，要連續空一段才算開口
  const open = Math.max(4, Math.round((b - a) * 0.4));
  const find = (at: number, dir: 1 | -1) => { for (let k = 0; k <= reach; k++) for (const u of [Math.round(at) + k, Math.round(at) - k]) { const [w, o] = dir > 0 ? [u - 1, u] : [u, u - 1]; if (on(w) && on(w - dir) && !Array.from({ length: open }, (_, i) => on(o + i * dir)).some(Boolean)) return u; } return at; };
  const p = find(a, 1), q = find(b, -1);
  return q - p > (b - a) * 0.6 ? [p, q] : [a, b];
}

/** 沒接到別的牆的端點，貼到線真正結束的地方 */
function snapEnd(g: Gray, wall: Rect, at: number, dir: 1 | -1, reach: number): number {
  const hz = isHorizontal(wall), v0 = Math.round(hz ? wall.y : wall.x), v1 = Math.round(hz ? bottom(wall) : right(wall)), max = hz ? g.w : g.h;
  const on = (u: number) => { if (u < 0 || u >= max) return false; for (let v = v0; v < v1; v++) if (g.data[hz ? v * g.w + u : u * g.w + v] < 150) return true; return false; };
  for (let k = 0; k <= reach; k++) for (const u of [Math.round(at) + k, Math.round(at) - k]) { const i = dir > 0 ? u - 1 : u, o = dir > 0 ? u : u - 1; if (on(i) && on(i - dir) && on(i - 2 * dir) && ![0, 1, 2, 3].some(n => on(o + n * dir))) return u; }
  return at;
}

export interface Traced { base: NonNullable<Project['base']>; walls: Rect[]; windows: (Rect & { balcony?: boolean })[]; doors: Door[]; rooms: Room[]; columns: Rect[]; review: string[]; scaled: boolean; snapped: number }

/** 把讀到的東西變成可以用的平面 */
export function buildTrace(t: TraceRead, img: { w: number; h: number }, gray: Gray | null, old: number): Traced {
  const X = img.w / 1000, Y = img.h / 1000, review: string[] = [];
  const px = (s: Seg): Seg => ({ x1: s.x1 * X, y1: s.y1 * Y, x2: s.x2 * X, y2: s.y2 * Y });
  const dims = t.dims.map(d => { const s = px(d); return { px: Math.hypot(s.x2 - s.x1, s.y2 - s.y1), cm: d.cm }; }), sc = scaleFrom(dims);
  let scale = sc.scale || old;
  if (!sc.used) review.push('圖上沒讀到尺寸標註，比例是暫定的。請用「校正比例」點一段已知長度，再往下做');
  else if (sc.used === 1) review.push('只讀到一個尺寸標註，請再量一面牆確認比例');
  if (sc.odd) review.push(`有 ${sc.odd} 個尺寸標註和其他的對不起來，已略過`);
  if (t.slanted) review.push('圖上有斜牆或弧牆。目前只能畫水平和垂直的牆，那些位置要自己用折線近似，尺寸以現場為準');

  // 牆：拉直、貼到圖上的線
  let snapped = 0, tilted = 0;
  const reach = Math.max(img.w, img.h) * 0.018, maxT = Math.min(Math.max(img.w, img.h) * 0.04, 45 / scale);
  let walls: Rect[] = [];
  for (const w of t.walls) {
    const s = px(w), dx = Math.abs(s.x2 - s.x1), dy = Math.abs(s.y2 - s.y1), hz = dx >= dy, len = Math.max(dx, dy);
    if (len < 8) continue;
    if (Math.min(dx, dy) > len * 0.2) { tilted++; continue; }
    const th = Math.min(maxT, Math.max(3, w.t ? w.t * (hz ? Y : X) : 12 / scale));
    const r: Rect = hz ? { x: Math.min(s.x1, s.x2), y: (s.y1 + s.y2) / 2 - th / 2, w: len, d: th } : { x: (s.x1 + s.x2) / 2 - th / 2, y: Math.min(s.y1, s.y2), w: th, d: len };
    const q = gray && snapWall(gray, r, reach, maxT);
    if (q) snapped++;
    walls.push(q ?? r);
  }
  if (tilted && !t.slanted) review.push(`有 ${tilted} 段斜的牆沒有描，請自己補`);
  if (gray && walls.length && snapped < walls.length * 0.7) review.push(`${walls.length - snapped} 段牆沒對到圖上的線，請逐段看一下`);

  // 端點接到垂直的牆，轉角才會密合
  const near = reach * 1.6;
  walls = walls.map(w => {
    const hz = isHorizontal(w); let [a, b] = hz ? [w.x, right(w)] : [w.y, bottom(w)];
    const cross = walls.filter(q => q !== w && isHorizontal(q) !== hz && (hz ? q.y - near < bottom(w) && bottom(q) + near > w.y : q.x - near < right(w) && right(q) + near > w.x));
    const ends = cross.map(q => (hz ? [q.x, right(q)] : [q.y, bottom(q)]));
    const s = ends.filter(e => Math.abs((e[0] + e[1]) / 2 - a) < near + (e[1] - e[0]) / 2).sort((p, q) => Math.abs(p[0] - a) - Math.abs(q[0] - a))[0], e = ends.filter(k => Math.abs((k[0] + k[1]) / 2 - b) < near + (k[1] - k[0]) / 2).sort((p, q) => Math.abs(p[1] - b) - Math.abs(q[1] - b))[0];
    if (s) a = s[0]; else if (gray) a = snapEnd(gray, w, a, -1, reach);
    if (e) b = e[1]; else if (gray) b = snapEnd(gray, w, b, 1, reach);
    return b - a < 4 ? w : hz ? { ...w, x: a, w: b - a } : { ...w, y: a, d: b - a };
  });
  // 同一直線、相連的牆併成一段
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < walls.length && !again; i++) for (let j = i + 1; j < walls.length && !again; j++) {
      const p = walls[i], q = walls[j], hz = isHorizontal(p); if (hz !== isHorizontal(q)) continue;
      const off = hz ? Math.abs(p.y + p.d / 2 - q.y - q.d / 2) : Math.abs(p.x + p.w / 2 - q.x - q.w / 2), gap = hz ? Math.max(p.x, q.x) - Math.min(right(p), right(q)) : Math.max(p.y, q.y) - Math.min(bottom(p), bottom(q));
      if (off > Math.max(3, 4 / scale) || gap > 2) continue;
      const long = Math.max(p.w, p.d) >= Math.max(q.w, q.d) ? p : q;
      walls[i] = hz ? { ...long, x: Math.min(p.x, q.x), w: Math.max(right(p), right(q)) - Math.min(p.x, q.x) } : { ...long, y: Math.min(p.y, q.y), d: Math.max(bottom(p), bottom(q)) - Math.min(p.y, q.y) };
      walls.splice(j, 1); again = true;
    }
  }

  // 原點放在室內西北角
  const inside = t.rooms.filter(r => r.kind !== 'balcony' && r.kind !== 'acdeck').flatMap(r => r.rects).map((r): Rect => ({ x: r.x * X, y: r.y * Y, w: r.w * X, d: r.d * Y }));
  const vs = walls.filter(w => !isHorizontal(w)), hs = walls.filter(isHorizontal), box0 = inside.length ? bounds(inside) : walls.length ? bounds(walls) : { x: 0, y: 0, w: img.w, d: img.h };
  const pull = (v: number, edges: number[], tol: number) => { let best = v, d = tol; for (const e of edges) if (Math.abs(e - v) < d) { d = Math.abs(e - v); best = e; } return best; };
  const ox = pull(box0.x, vs.map(right), near), oy = pull(box0.y, hs.map(bottom), near);
  const cm = (r: Rect): Rect => { const x = Math.round((r.x - ox) * scale), y = Math.round((r.y - oy) * scale); return { x, y, w: Math.max(1, Math.round((right(r) - ox) * scale) - x), d: Math.max(1, Math.round((bottom(r) - oy) * scale) - y) }; };
  const W = walls.map(cm), VS = W.filter(w => !isHorizontal(w)), HS = W.filter(isHorizontal), tol = Math.max(12, near * scale);

  // 房間：四邊貼到牆面，沒有牆的邊貼到隔壁房間
  const rooms: Room[] = [], placed: Rect[] = []; let clash = 0;
  for (const r of t.rooms) {
    const rects: Rect[] = [];
    for (const q of r.rects) {
      const c = cm({ x: q.x * X, y: q.y * Y, w: q.w * X, d: q.d * Y });
      const sideX = VS.filter(w => w.y < bottom(c) - 10 && bottom(w) > c.y + 10), sideY = HS.filter(w => w.x < right(c) - 10 && right(w) > c.x + 10);
      const soft = tol * 0.7;
      const edge = (v: number, wall: number[], room: number[]) => (wall.some(e => Math.abs(e - v) < tol) ? pull(v, wall, tol) : pull(v, room, soft));
      const x0 = edge(c.x, sideX.map(right), placed.map(right)), x1 = edge(right(c), sideX.map(w => w.x), placed.map(k => k.x)), y0 = edge(c.y, sideY.map(bottom), placed.map(bottom)), y1 = edge(bottom(c), sideY.map(w => w.y), placed.map(k => k.y));
      let n: Rect | null = { x: x0, y: y0, w: x1 - x0, d: y1 - y0 };
      for (const k of placed) {
        const o: Rect | null = n && overlap(n, k); if (!n || !o) continue;
        // 小重疊就切掉，大重疊代表讀錯了
        if (area(o) > area(n) * 0.35) { clash++; n = null; break; }
        if (o.w <= o.d) n = o.x > n.x + 0.1 ? { ...n, w: o.x - n.x } : { ...n, x: right(o), w: right(n) - right(o) };
        else n = o.y > n.y + 0.1 ? { ...n, d: o.y - n.y } : { ...n, y: bottom(o), d: bottom(n) - bottom(o) };
      }
      if (n && n.w >= 20 && n.d >= 20) { rects.push(n); placed.push(n); }
    }
    if (!rects.length) continue;
    let name = r.name, k = 2; while (rooms.some(z => z.name === name)) name = `${r.name} ${k++}`;
    rooms.push({ id: uid('r'), name, kind: r.kind, rects });
  }
  if (clash) review.push(`有 ${clash} 塊房間範圍互相重疊，沒有放進來，請用「房間」工具補框`);

  // 開口：落在牆上；牆在門口斷掉的，補一段牆讓開口有依附
  const on = (s: Seg, what: string): Rect | null => {
    const q = px(s), hz = Math.abs(q.x2 - q.x1) >= Math.abs(q.y2 - q.y1);
    const m: [number, number] = [(q.x1 + q.x2) / 2, (q.y1 + q.y2) / 2], own = walls.filter(w => isHorizontal(w) === hz && (hz ? w.x <= m[0] && right(w) >= m[0] && Math.abs(w.y + w.d / 2 - m[1]) < near : w.y <= m[1] && bottom(w) >= m[1] && Math.abs(w.x + w.w / 2 - m[0]) < near)).sort((i, j) => (hz ? Math.abs(i.y - m[1]) - Math.abs(j.y - m[1]) : Math.abs(i.x - m[0]) - Math.abs(j.x - m[0])))[0];
    if (gray && own) { const [u, v] = hz ? snapGap(gray, own, Math.min(q.x1, q.x2), Math.max(q.x1, q.x2), reach) : snapGap(gray, own, Math.min(q.y1, q.y2), Math.max(q.y1, q.y2), reach); if (hz) { q.x1 = u; q.x2 = v; } else { q.y1 = u; q.y2 = v; } }
    const a = cm({ x: Math.min(q.x1, q.x2), y: Math.min(q.y1, q.y2), w: Math.abs(q.x2 - q.x1), d: Math.abs(q.y2 - q.y1) });
    const mid: [number, number] = [a.x + a.w / 2, a.y + a.d / 2], L = hz ? a.w : a.d; if (L < 35) return null;
    const line = (hz ? HS : VS).map(w => ({ w, off: hz ? Math.abs(w.y + w.d / 2 - mid[1]) : Math.abs(w.x + w.w / 2 - mid[0]) })).filter(k => k.off < tol + 8).sort((p, z) => p.off - z.off);
    let host = line.find(({ w }) => (hz ? w.x - 5 <= mid[0] && right(w) + 5 >= mid[0] : w.y - 5 <= mid[1] && bottom(w) + 5 >= mid[1]))?.w;
    if (!host) {
      const side = line.find(({ w }) => (hz ? Math.min(Math.abs(w.x - right(a)), Math.abs(right(w) - a.x)) : Math.min(Math.abs(w.y - bottom(a)), Math.abs(bottom(w) - a.y))) < tol * 2)?.w;
      if (!side) { review.push(`有一個${what}附近沒有牆，沒有放進來，請自己補`); return null; }
      // 牆在這裡斷開：開口就是兩段牆之間的空隙
      const lo0 = hz ? a.x : a.y, hi0 = hz ? right(a) : bottom(a), lo = pull(lo0, line.map(k => (hz ? right(k.w) : bottom(k.w))), tol), hi = pull(hi0, line.map(k => (hz ? k.w.x : k.w.y)), tol);
      host = hz ? { ...side, x: lo, w: hi - lo } : { ...side, y: lo, d: hi - lo }; W.push(host); (hz ? HS : VS).push(host);
      return { ...host };
    }
    const lo = Math.max(hz ? host.x : host.y, hz ? a.x : a.y), hi = Math.min(hz ? right(host) : bottom(host), hz ? right(a) : bottom(a));
    return hi - lo < 35 ? null : hz ? { x: lo, y: host.y, w: hi - lo, d: host.d } : { x: host.x, y: lo, w: host.w, d: hi - lo };
  };
  const windows = t.windows.flatMap(w => { const r = on(w, '窗'); return r ? [{ ...r, ...(w.balcony ? { balcony: true } : {}) }] : []; });
  const PRIVATE: RoomKind[] = ['bath', 'bedroom', 'study', 'kitchen', 'balcony'];
  const doors: Door[] = []; let guessed = 0;
  for (const d of t.doors) {
    const r = on(d, d.entrance ? '大門' : '門'); if (!r || doors.some(k => overlap(k, r))) continue;
    const hz = isHorizontal(r), at = (s: Side) => { const probe: Rect = s === 'n' ? { x: r.x, y: r.y - 20, w: r.w, d: 15 } : s === 's' ? { x: r.x, y: bottom(r) + 5, w: r.w, d: 15 } : s === 'w' ? { x: r.x - 20, y: r.y, w: 15, d: r.d } : { x: right(r) + 5, y: r.y, w: 15, d: r.d }; return rooms.find(k => k.rects.some(q => overlap(q, probe))); };
    const sides: Side[] = hz ? ['n', 's'] : ['w', 'e'], [A, B] = sides.map(at);
    const own = d.entrance ? A ?? B : PRIVATE.map(k => [A, B].find(q => q?.kind === k)).find(Boolean) ?? A ?? B;
    let swing = d.swing && sides.includes(d.swing) ? d.swing : null;
    if (!swing) { guessed++; swing = (own && own === A) !== d.entrance ? sides[0] : sides[1]; }
    doors.push({ id: uid('d'), name: d.entrance ? '大門' : own ? `${own.name}門` : `門 ${doors.length + 1}`, room: own?.id ?? '', ...r, swing, hinge: d.hinge, type: d.type, ...(d.entrance ? { entrance: true } : {}) });
  }
  if (guessed) review.push(`有 ${guessed} 扇門看不出往哪邊開，先當作房門往裡開、大門往外開`);
  if (doors.length && !doors.some(d => d.entrance)) review.push('沒找到大門，請在圖上點一扇門，設成大門');
  for (const r of rooms) if (!['balcony', 'acdeck', 'hall', 'entry', 'living', 'dining', 'kitchen'].includes(r.kind) && !doors.some(d => r.rects.some(q => overlap({ x: q.x - 25, y: q.y - 25, w: q.w + 50, d: q.d + 50 }, d)))) review.push(`${r.name}沒有找到門`);
  // 標註的長度和描出來的比一比
  const off = t.dims.map(d => { const s = px(d), have = Math.hypot(s.x2 - s.x1, s.y2 - s.y1) * scale; return { cm: d.cm, have: round(have) }; }).filter(d => Math.abs(d.have / d.cm - 1) > 0.02 && Math.abs(d.have / d.cm - 1) < 0.06);
  if (off.length) review.push(`標註 ${off.slice(0, 3).map(d => d.cm).join('、')} 的那幾段和描出來的差超過 2%，請對一下`);
  return { base: { w: img.w, h: img.h, scale, ox, oy }, walls: W, windows, doors, rooms, columns: t.columns.map(c => cm({ x: c.x * X, y: c.y * Y, w: c.w * X, d: c.d * Y })), review: [...review, ...t.unsure], scaled: sc.used > 0, snapped };
}
