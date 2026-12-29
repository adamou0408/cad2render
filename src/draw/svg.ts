import type { Item, Rect } from '../core/types';
import { overlap } from '../core/geometry';

export const FONT = "'Noto Sans CJK TC','Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif";
export const esc = (s: unknown) => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const n = (v: number) => String(Math.round(v * 100) / 100);

export const rect = (r: Rect, attr: string) => `<rect x="${n(r.x)}" y="${n(r.y)}" width="${n(r.w)}" height="${n(r.d)}" ${attr}/>`;
export const line = (x1: number, y1: number, x2: number, y2: number, attr: string) => `<path d="M${n(x1)} ${n(y1)}L${n(x2)} ${n(y2)}" ${attr}/>`;

export function textWidth(s: string, size: number): number {
  let w = 0;
  for (const ch of s) w += /[\u2e80-\uffef]/.test(ch) ? 1 : /[×.\s:|]/.test(ch) ? 0.45 : 0.6;
  return w * size;
}

/** 文字一律加白色外框，避免壓線 */
export function text(x: number, y: number, s: string, size: number, o: { fill?: string; anchor?: 'start' | 'middle' | 'end'; rot?: number; weight?: number; halo?: string; haloW?: number } = {}) {
  const { fill = '#222', anchor = 'middle', rot, weight = 400, halo = '#fff', haloW = size * 0.24 } = o;
  const t = rot ? ` transform="rotate(${rot} ${n(x)} ${n(y)})"` : '';
  return `<text x="${n(x)}" y="${n(y)}" font-size="${n(size)}" text-anchor="${anchor}" dominant-baseline="central" font-weight="${weight}" fill="${fill}" stroke="${halo}" stroke-width="${n(haloW)}" stroke-linejoin="round" paint-order="stroke"${t}>${esc(s)}</text>`;
}

export const svgDoc = (vb: Rect, body: string, bg: string, defs = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(vb.x)} ${n(vb.y)} ${n(vb.w)} ${n(vb.d)}" font-family="${FONT.replace(/"/g, "'")}"><defs>${defs}</defs>${rect(vb, `fill="${bg}"`)}${body}</svg>`;

/** 把「背面朝北」的標準畫法轉到物件實際方向。u 沿寬、v 為離背面的距離。 */
export function orient(i: Item): { m: string; w: number; d: number } {
  switch (i.back) {
    case 'e': return { m: `matrix(0 1 -1 0 ${n(i.x + i.w)} ${n(i.y)})`, w: i.d, d: i.w };
    case 's': return { m: `matrix(-1 0 0 -1 ${n(i.x + i.w)} ${n(i.y + i.d)})`, w: i.w, d: i.d };
    case 'w': return { m: `matrix(0 -1 1 0 ${n(i.x)} ${n(i.y + i.d)})`, w: i.d, d: i.w };
    default: return { m: `matrix(1 0 0 1 ${n(i.x)} ${n(i.y)})`, w: i.w, d: i.d };
  }
}

export interface Placed { box: Rect; svg: string; text: string }

/** 標籤排版：先試物件內，再縮字，最後拉引線到旁邊；不與已放的標籤相疊 */
export class Labels {
  placed: Placed[] = [];
  missed: string[] = [];
  constructor(private bounds: Rect, private color: string) {}

  private free = (b: Rect) => b.x >= this.bounds.x && b.y >= this.bounds.y && b.x + b.w <= this.bounds.x + this.bounds.w && b.y + b.d <= this.bounds.y + this.bounds.d
    && !this.placed.some(p => overlap(p.box, b));

  reserve(box: Rect) { this.placed.push({ box, svg: '', text: '' }); }

  private box(cx: number, cy: number, lines: string[], size: number, rot: boolean): Rect {
    const w = Math.max(...lines.map(l => textWidth(l, size))) + size * 0.3, h = lines.length * size * 1.2;
    return rot ? { x: cx - h / 2, y: cy - w / 2, w: h, d: w } : { x: cx - w / 2, y: cy - h / 2, w, d: h };
  }

  private emit(cx: number, cy: number, lines: string[], size: number, rot: boolean, color: string, weight: number, lead = '') {
    const box = this.box(cx, cy, lines, size, rot);
    const svg = lead + lines.map((l, k) => {
      const off = (k - (lines.length - 1) / 2) * size * 1.2;
      return rot ? text(cx + off, cy, l, size, { fill: color, rot: -90, weight }) : text(cx, cy + off, l, size, { fill: color, weight });
    }).join('');
    this.placed.push({ box, svg, text: lines.join(' ') });
  }

  /** 先試 r 裡面，放不下就在 r 附近找空位並畫引線 */
  add(r: Rect, a: string, b: string, size: number, o: { color?: string; weight?: number; min?: number; avoid?: Rect[] } = {}) {
    const color = o.color ?? this.color, weight = o.weight ?? 400, min = o.min ?? size * 0.7;
    const cx = r.x + r.w / 2, cy = r.y + r.d / 2;
    const forms: [string[], boolean][] = b ? [[[`${a} ${b}`], false], [[a, b], false], [[`${a} ${b}`], true], [[a, b], true]] : [[[a], false], [[a], true]];
    if (r.d > r.w * 1.6) forms.sort((p, q) => Number(q[1]) - Number(p[1]));
    for (let s = size; s >= min - 0.01; s -= size * 0.1) for (const [lines, rot] of forms)
      for (const [fx, fy] of [[0, 0], [0, 0.25], [0, -0.25], [0.25, 0], [-0.25, 0]]) {
        const x = cx + fx * r.w, y = cy + fy * r.d, bx = this.box(x, y, lines, s, rot);
        if (bx.w <= r.w + 2 && bx.d <= r.d + 2 && Math.abs(bx.x + bx.w / 2 - cx) + bx.w / 2 <= r.w / 2 + 1 && Math.abs(bx.y + bx.d / 2 - cy) + bx.d / 2 <= r.d / 2 + 1 && this.free(bx))
          return this.emit(x, y, lines, s, rot, color, weight);
      }
    const s = Math.max(min, size * 0.8);
    for (const strict of [true, false]) for (let dist = 4; dist < 150; dist += 7) for (const [lines, rot] of forms.slice(0, 2)) {
      const bx = this.box(cx, cy, lines, s, rot);
      const dx = r.w / 2 + bx.w / 2 + dist, dy = r.d / 2 + bx.d / 2 + dist;
      for (const [x, y] of [[cx, cy + dy], [cx, cy - dy], [cx + dx, cy], [cx - dx, cy], [cx + dx, cy + dy], [cx - dx, cy + dy], [cx + dx, cy - dy], [cx - dx, cy - dy]]) {
        const q = this.box(x, y, lines, s, rot);
        if (!this.free(q) || (strict && o.avoid?.some(v => overlap(v, q)))) continue;
        const ex = Math.max(q.x, Math.min(cx, q.x + q.w)), ey = Math.max(q.y, Math.min(cy, q.y + q.d));
        const tx = Math.max(r.x, Math.min(ex, r.x + r.w)), ty = Math.max(r.y, Math.min(ey, r.y + r.d));
        return this.emit(x, y, lines, s, rot, color, weight, dist > 8 ? line(tx, ty, ex, ey, `stroke="${color}" stroke-width="0.8" fill="none"`) : '');
      }
    }
    this.missed.push(`${a} ${b}`.trim());
  }

  get svg() { return this.placed.map(p => p.svg).join(''); }
}
