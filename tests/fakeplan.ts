import type { Gray } from '../src/core/tracing';
import { bottom, isHorizontal, right } from '../src/core/geometry';
import type { Project, Rect } from '../src/core/types';

/** 固定種子的亂數，測試結果才會每次一樣 */
const rng = (s: number) => () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff - 0.5) * 2;

/** 把格局畫成一張點陣圖，再假裝模型回報了有誤差的座標 */
export function fake(p: Project, o: { noise: number; hollow?: boolean; seed?: number; dims?: boolean }) {
  const S = 1.7, pad = 130, all: Rect[] = [...p.shell.walls, ...p.rooms.flatMap(r => r.rects)];
  const x0 = Math.min(...all.map(r => r.x)) - pad, y0 = Math.min(...all.map(r => r.y)) - pad, w = Math.round((Math.max(...all.map(right)) + pad - x0) * S), h = Math.round((Math.max(...all.map(bottom)) + pad - y0) * S);
  const g: Gray = { w, h, data: new Uint8Array(w * h).fill(250) };
  const fill = (r: Rect, v: number, m = 0) => { for (let y = Math.round((r.y - y0) * S) + m; y < Math.round((bottom(r) - y0) * S) - m; y++) for (let x = Math.round((r.x - x0) * S) + m; x < Math.round((right(r) - x0) * S) - m; x++) g.data[y * w + x] = v; };
  for (const q of p.shell.walls) fill(q, 30);
  if (o.hollow) for (const q of p.shell.walls) fill(q, 250, 2);
  for (const q of [...p.shell.windows, ...p.draft.doors]) fill(q, 250);
  const n = rng(o.seed ?? 7), X = (v: number) => ((v - x0) * S / w) * 1000 + n() * o.noise, Y = (v: number) => ((v - y0) * S / h) * 1000 + n() * o.noise;
  const mid = (r: Rect) => (isHorizontal(r) ? { x1: X(r.x), y1: Y(r.y + r.d / 2), x2: X(right(r)), y2: Y(r.y + r.d / 2) } : { x1: X(r.x + r.w / 2), y1: Y(r.y), x2: X(r.x + r.w / 2), y2: Y(bottom(r)) });
  const b = { x: Math.min(...p.shell.walls.map(q => q.x)), y: Math.min(...p.shell.walls.map(q => q.y)), r: Math.max(...p.shell.walls.map(right)), b: Math.max(...p.shell.walls.map(bottom)) };
  const N = o.noise; o.noise = Math.min(N, 1.5);
  const dims = o.dims === false ? [] : [{ x1: X(b.x), y1: Y(b.y - 60), x2: X(b.r), y2: Y(b.y - 60), cm: b.r - b.x }, { x1: X(b.x - 60), y1: Y(b.y), x2: X(b.x - 60), y2: Y(b.b), cm: b.b - b.y }];
  o.noise = N;
  const said = {
    walls: p.shell.walls.map(mid), windows: p.shell.windows.map(v => ({ ...mid(v), balcony: !!v.balcony })),
    doors: p.draft.doors.map(d => ({ ...mid(d), swing: d.swing, hinge: d.hinge, type: d.type, entrance: !!d.entrance })),
    rooms: p.rooms.map(r => ({ name: r.name, kind: r.kind, rects: r.rects.map(q => { const a = X(q.x), c = Y(q.y); return [a, c, X(right(q)) - a, Y(bottom(q)) - c]; }) })), dims, columns: [], slanted: false, unsure: [],
  };
  return { said, g, img: { w, h } };
}
