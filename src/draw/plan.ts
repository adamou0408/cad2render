import type { Door, Item, Layout, MepKind, Project, Rect, Room } from '../core/types';
import { bottom, bounds, clearance, doorWidth, faceSize, facing, isHorizontal, opposite, overlap, PING, right, roomArea, roomOf, round, sizeLabel, solidWalls } from '../core/geometry';
import { esc, Labels, line, n, orient, rect, svgDoc, text } from './svg';

export type PlanStyle = 'water' | 'clean' | 'cad';
export const STYLE_NAME: Record<PlanStyle, string> = { water: '水彩風', clean: '乾淨風', cad: 'CAD 風' };

export interface PlanOptions {
  style: PlanStyle;
  /** 只畫這一間 */
  room?: string;
  version: string;
  date: string;
  /** 畫面上互動用：不畫圖框與尺寸鏈 */
  bare?: boolean;
  selected?: string;
  /** 疊上機電點位 */
  mep?: boolean;
  flags?: Record<string, 'fail' | 'warn'>;
}

const MAG = '#cc33cc', YEL = '#d1a400', BLUE = '#2b6cb0';

const FLOOR: Record<Room['kind'], string> = {
  living: 'wood', dining: 'wood', kitchen: 'wood', hall: 'wood', bedroom: 'wood', study: 'wood',
  entry: '#e4e1db', bath: '#cfd3d4', balcony: '#dfdcd5', acdeck: '#e6e6e4',
};

export interface PlanResult { svg: string; w: number; h: number; overlaps: string[]; missed: string[] }

export function drawPlan(p: Project, layout: Layout, o: PlanOptions): PlanResult {
  const cad = o.style === 'cad', clean = o.style === 'clean', water = o.style === 'water';
  const room = o.room ? p.rooms.find(r => r.id === o.room) : undefined;
  const all = p.rooms.flatMap(r => r.rects);
  const base = all.length ? all : p.shell.walls.length ? p.shell.walls : [{ x: 0, y: 0, w: 600, d: 600 }];
  const core = bounds(room ? room.rects : base);
  const m = o.bare ? 40 : room ? 75 : 120;
  const vb: Rect = { x: core.x - m, y: core.y - m, w: core.w + 2 * m, d: core.d + 2 * m };
  if (!o.bare && !room) vb.d += o.mep ? 165 : 95;
  if (!o.bare && room) { vb.d += 84; vb.y -= 20; vb.d += 20; }
  const inView = (r: Rect) => !!overlap(r, vb);
  const items = layout.items.filter(i => (room ? roomOf(i, p.rooms)?.id === room.id : true));
  const ink = cad ? '#111' : clean ? '#444' : '#5a4a3c';
  let b = '';

  // 地板
  if (!cad) for (const r of p.rooms) {
    const wood = FLOOR[r.kind] === 'wood';
    const fill = clean ? (wood ? '#f6f3ee' : '#eef0f1') : wood ? 'url(#wood)' : FLOOR[r.kind];
    b += r.rects.map(q => rect(q, `fill="${fill}"`)).join('');
    if (water && r.kind === 'bath') b += r.rects.map(q => rect(q, 'fill="url(#tile)"')).join('');
  }
  if (cad) for (const r of p.rooms.filter(r => r.kind === 'acdeck' || r.kind === 'balcony')) b += r.rects.map(q => rect(q, 'fill="none" stroke="#999" stroke-width="1"')).join('');

  // 家具
  const order = [...items].sort((a, c) => (a.model === 'rug' ? -1 : 0) - (c.model === 'rug' ? -1 : 0) || a.z - c.z || a.top - c.top);
  for (const i of order) {
    const under = i.under ? ' opacity="0.55" stroke-dasharray="5 4"' : '';
    b += `<g data-id="${esc(i.id)}"${o.mep ? ' opacity="0.4"' : under}>${drawItem(i, o.style)}</g>`;
  }

  // 牆、柱、管道間
  const wallFill = cad ? '#9a9a9a' : clean ? '#8d9196' : '#6b625a';
  for (const w of solidWalls(p.shell, layout.doors)) {
    b += rect(w, `fill="${cad && w.isNew ? '#fff' : wallFill}" stroke="${cad ? '#333' : wallFill}" stroke-width="${cad ? 1 : 0.5}"`);
    if (cad && w.isNew) b += rect(w, 'fill="url(#hatch)" stroke="#333" stroke-width="1"');
  }
  for (const c of p.shell.columns) b += rect(c, `fill="${cad ? '#777' : clean ? '#5f656b' : '#463f39'}"`);
  for (const s of p.shell.shafts) b += rect(s, `fill="#fff" stroke="${ink}" stroke-width="1.2"`) + line(s.x, s.y, right(s), bottom(s), `stroke="${ink}"`) + line(right(s), s.y, s.x, bottom(s), `stroke="${ink}"`);
  // 窗
  for (const w of p.shell.windows) {
    const hz = isHorizontal(w), at = `stroke="${BLUE}" stroke-width="1.6" fill="none"`;
    b += rect(w, `fill="#fff" stroke="${BLUE}" stroke-width="1.6"`);
    b += hz ? line(w.x, w.y + w.d / 2, right(w), w.y + w.d / 2, at) : line(w.x + w.w / 2, w.y, w.x + w.w / 2, bottom(w), at);
  }
  // 門
  for (const d of layout.doors) b += `<g data-id="${esc(d.id)}">${drawDoor(d, cad ? '#111' : ink)}</g>`;
  const main = layout.doors.find(d => d.entrance);
  if (main && !room) {
    const c = main.x + main.w / 2, y = bottom(main) + (main.swing === 's' ? 12 : 8);
    b += `<path d="M${n(c)} ${n(y)}l-11 18h22z" fill="${cad ? '#d00' : '#c9733a'}"/>`;
  }

  // ── 標籤 ──
  const labels = new Labels(vb, ink);
  // 外圍尺寸鏈先占位
  let chain = '';
  if (!o.bare) {
    const c = dimensionChains(p, layout, room, core, room ? 9 : 13);
    chain = c.svg; c.boxes.forEach(q => labels.reserve(q));
  }
  const measures = o.bare || o.mep ? [] : measure(p, layout).filter(q => !room || overlap({ x: Math.min(q.x1, q.x2) - 1, y: Math.min(q.y1, q.y2) - 1, w: Math.abs(q.x2 - q.x1) + 2, d: Math.abs(q.y2 - q.y1) + 2 }, core));
  const mSize = room ? 9 : 11;
  let meas = '';
  if (!cad) for (const q of measures) {
    const at = `stroke="#2b6cb0" stroke-width="1.2" fill="none"`, hz = q.y1 === q.y2, cx = (q.x1 + q.x2) / 2, cy = (q.y1 + q.y2) / 2;
    meas += line(q.x1, q.y1, q.x2, q.y2, at) + (hz ? line(q.x1, q.y1 - 4, q.x1, q.y1 + 4, at) + line(q.x2, q.y1 - 4, q.x2, q.y1 + 4, at) : line(q.x1 - 4, q.y1, q.x1 + 4, q.y1, at) + line(q.x1 - 4, q.y2, q.x1 + 4, q.y2, at));
    labels.add({ x: cx - 16, y: cy - 7, w: 32, d: 14 }, q.label, '', mSize, { color: '#2b6cb0', weight: 700, avoid: items });
  }
  // 房名：挑房間裡最空的位置
  const roomsShown = (room ? [room] : p.rooms).filter(r => r.rects.some(inView));
  for (const r of roomsShown) {
    if (r.kind === 'acdeck' && o.bare) continue;
    const big = r.kind !== 'hall' && r.kind !== 'acdeck' && r.kind !== 'bath';
    const size = o.bare ? (big ? 26 : 20) : big ? 19 : 14;
    const name = cad ? `-${r.name}-` : r.name;
    const a = roomArea(r), sub = o.bare || r.kind === 'acdeck' ? '' : `${a.toFixed(1)}㎡ ${(a / PING).toFixed(1)}坪`;
    placeRoom(labels, r, items, name, sub, size, cad ? '#111' : water ? '#3d3127' : '#333');
  }
  // 家具尺寸：相同的家具只標一次
  if (!o.bare && !o.mep) {
    const groups = new Map<string, Item[]>();
    for (const i of items) {
      const f = faceSize(i), key = `${i.name}|${round(f.width)}|${round(f.depth)}|${roomOf(i, p.rooms)?.id}`;
      groups.set(key, [...(groups.get(key) ?? []), i]);
    }
    const fs = room ? 8.6 : 10.5;
    const list = [...groups.values()].sort((a, c) => Math.min(a[0].w, a[0].d) - Math.min(c[0].w, c[0].d));
    for (const g of list) {
      const i = g[0];
      const dim = sizeLabel(i) + (g.length > 1 ? `（${g.length}）` : '');
      const color = cad ? (i.kind === 'cabinet' ? '#8a6d00' : i.kind === 'fixture' ? '#111' : '#a01fa0') : ink;
      labels.add(i, i.name, dim + (i.toCeiling && i.z === 0 ? '到頂' : ''), fs, { color, min: fs * 0.72, avoid: items });
    }
  }
  b += meas + chain + `<g pointer-events="none">${labels.svg}</g>`;

  if (o.mep) b += mepLayer(p, layout, vb);

  // 互動標示
  if (o.flags) for (const i of items) if (o.flags[i.id]) b += rect(i, `fill="none" stroke="${o.flags[i.id] === 'fail' ? '#d22' : '#e08a00'}" stroke-width="3" pointer-events="none"`);
  if (o.selected) {
    const s = layout.items.find(i => i.id === o.selected) ?? layout.doors.find(i => i.id === o.selected);
    if (s) b += rect({ x: s.x - 3, y: s.y - 3, w: s.w + 6, d: s.d + 6 }, 'fill="#1b5e8c22" stroke="#1b5e8c" stroke-width="4" pointer-events="none"');
  }

  if (!o.bare) b += titleBlock(p, vb, o, room, cad);
  if (clean && !o.bare && !room) b += human(vb.x + vb.w - 60, vb.y + vb.d - 105, 0.36);
  const defs = `
<pattern id="wood" width="120" height="48" patternUnits="userSpaceOnUse"><rect width="120" height="48" fill="#ecd9bd"/><path d="M0 0H120M0 12H120M0 24H120M0 36H120M30 0V12M85 12V24M15 24V36M70 36V48" stroke="#d8bf9b" stroke-width="1"/><path d="M5 6h60M40 18h55M20 30h40M60 42h50" stroke="#e2cba9" stroke-width="2"/></pattern>
<pattern id="tile" width="30" height="30" patternUnits="userSpaceOnUse"><path d="M0 0H30M0 0V30" stroke="#fff" stroke-width="1"/></pattern>
<pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V7" stroke="#333" stroke-width="1.4"/></pattern>`;
  const real = labels.placed.filter(q => q.text);
  const overlaps: string[] = [];
  real.forEach((q, k) => real.slice(k + 1).forEach(z => { if (overlap(q.box, z.box)) overlaps.push(`${q.text} / ${z.text}`); }));
  const w = o.bare ? vb.w : room ? 1170 : 1170;
  return { svg: svgDoc(vb, b, cad ? '#fff' : clean ? '#fff' : '#fbf7ef', defs), w, h: Math.round((w * vb.d) / vb.w), overlaps, missed: labels.missed };
}

function placeRoom(labels: Labels, r: Room, items: Item[], name: string, sub: string, size: number, color: string) {
  const w = Math.max(name.length * size, sub.length * size * 0.42) + 6, h = sub ? size * 2 : size * 1.25;
  let best: Rect | null = null, score = Infinity;
  for (const q of r.rects) for (let x = q.x + 3; x + w <= right(q) - 2; x += 9) for (let y = q.y + 3; y + h <= bottom(q) - 2; y += 9) {
    const c = { x, y, w, d: h };
    if (labels.placed.some(l => overlap(l.box, c))) continue;
    const cover = items.filter(i => i.model !== 'rug' && !i.under).reduce((s, i) => { const v = overlap(i, c); return s + (v ? v.w * v.d : 0); }, 0);
    const s = cover * 3 + Math.hypot(x + w / 2 - q.x - q.w / 2, y + h / 2 - q.y - q.d / 2);
    if (s < score) { score = s; best = c; }
  }
  if (!best) { labels.add(r.rects[0], name, '', size * 0.8, { color, weight: 700, min: size * 0.5 }); return; }
  const cx = best.x + best.w / 2;
  labels.placed.push({
    box: best, text: name,
    svg: text(cx, best.y + size * 0.62, name, size, { fill: color, weight: 700 }) + (sub ? text(cx, best.y + size * 1.55, sub, size * 0.58, { fill: color }) : ''),
  });
}

/** 主要淨距 */
export function measure(p: Project, layout: Layout) {
  const out: { x1: number; y1: number; x2: number; y2: number; label: string }[] = [];
  const walls: Rect[] = [...p.shell.walls, ...p.shell.columns];
  const solid = (except: string[]) => [...walls, ...layout.items.filter(i => i.model !== 'rug' && i.model !== 'chair' && i.model !== 'round' && i.z < 120 && !i.under && !except.includes(i.id))];
  const ray = (i: Item, side: 'n' | 'e' | 's' | 'w', at = 0.5) => {
    const long = i.model === 'bed' && side !== opposite[i.back ?? 'n'];
    const lane: Rect = !long ? i : i.back === 'n' ? { x: i.x, y: i.y + i.d * 0.4, w: i.w, d: i.d * 0.6 } : i.back === 's' ? { x: i.x, y: i.y, w: i.w, d: i.d * 0.6 } : i.back === 'w' ? { x: i.x + i.w * 0.4, y: i.y, w: i.w * 0.6, d: i.d } : { x: i.x, y: i.y, w: i.w * 0.6, d: i.d };
    const g = round(clearance(lane, side, solid([i.id])), 0);
    if (g < 20 || g > 500) return;
    const cx = i.x + i.w * at, cy = i.y + i.d * at;
    if (side === 'e') out.push({ x1: right(i), y1: cy, x2: right(i) + g, y2: cy, label: String(g) });
    if (side === 'w') out.push({ x1: i.x - g, y1: cy, x2: i.x, y2: cy, label: String(g) });
    if (side === 's') out.push({ x1: cx, y1: bottom(i), x2: cx, y2: bottom(i) + g, label: String(g) });
    if (side === 'n') out.push({ x1: cx, y1: i.y - g, x2: cx, y2: i.y, label: String(g) });
  };
  for (const i of layout.items) {
    if (!i.back) continue;
    if (i.model === 'sofa' || i.model === 'counter') ray(i, facing(i)!, 0.75);
    if (i.model === 'bed') { ray(i, opposite[i.back], 0.3); const s = i.back === 'n' || i.back === 's' ? (['w', 'e'] as const) : (['n', 's'] as const); s.forEach(q => ray(i, q, 0.8)); }
    if (i.model === 'chair' && layout.items.some(t => t.model === 'table' && overlap({ x: i.x - 40, y: i.y - 40, w: i.w + 80, d: i.d + 80 }, t))) { const g = clearance(i, i.back, solid([i.id])); if (g < 200) ray(i, i.back); }
  }
  for (const h of p.rooms.filter(r => r.kind === 'hall')) {
    const r = h.rects[0];
    if (isHorizontal(r)) out.push({ x1: r.x + r.w * 0.15, y1: r.y, x2: r.x + r.w * 0.15, y2: bottom(r), label: String(round(r.d)) });
    else out.push({ x1: r.x, y1: r.y + r.d * 0.15, x2: right(r), y2: r.y + r.d * 0.15, label: String(round(r.w)) });
  }
  return out;
}

/** 外圍尺寸鏈：每一側取最外面的房間寬度，再加總長 */
function dimensionChains(p: Project, layout: Layout, room: Room | undefined, core: Rect, size: number) {
  let svg = ''; const boxes: Rect[] = [];
  const at = 'stroke="#555" stroke-width="1" fill="none"';
  const shown = room ? [room] : p.rooms.filter(r => r.kind !== 'balcony' && r.kind !== 'acdeck');
  const rects = shown.flatMap(r => r.rects), owner = shown.flatMap(r => r.rects.map(() => r.id));
  if (!rects.length) return { svg, boxes };
  const inner = bounds(rects);
  const seg = (hz: boolean, a: number, b: number, c: number) => {
    const len = round(b - a);
    svg += hz ? line(a, c, b, c, at) + line(a, c - 5, a, c + 5, at) + line(b, c - 5, b, c + 5, at) : line(c, a, c, b, at) + line(c - 5, a, c + 5, a, at) + line(c - 5, b, c + 5, b, at);
    if (len < 25) return;
    svg += hz ? text((a + b) / 2, c - size * 0.75, String(len), size) : text(c - size * 0.75, (a + b) / 2, String(len), size, { rot: -90 });
  };
  const run = (hz: boolean, first: boolean, c: number) => {
    const cuts = [...new Set(rects.flatMap(r => hz ? [r.x, right(r)] : [r.y, bottom(r)]))].sort((a, b) => a - b);
    let cur: { r: string; a: number; b: number } | null = null;
    const flush = () => { if (cur) seg(hz, (cur as { a: number }).a, (cur as { b: number }).b, c); cur = null; };
    for (let k = 0; k + 1 < cuts.length; k++) {
      const mid = (cuts[k] + cuts[k + 1]) / 2;
      let pick = -1, best = Infinity;
      rects.forEach((r, q) => {
        const inside = hz ? mid > r.x && mid < right(r) : mid > r.y && mid < bottom(r);
        const v = hz ? (first ? r.y : -bottom(r)) : first ? r.x : -right(r);
        if (inside && v < best) { best = v; pick = q; }
      });
      if (pick < 0) { flush(); continue; }
      const key = `${owner[pick]}|${best}`;
      if (cur && (cur as { r: string }).r === key) (cur as { b: number }).b = cuts[k + 1];
      else { flush(); cur = { r: key, a: cuts[k], b: cuts[k + 1] }; }
    }
    flush();
  };
  const g = room ? 32 : 40, step = room ? 0 : 36;
  run(true, true, core.y - g); run(true, false, core.y + core.d + (room ? g : 62)); run(false, true, core.x - g + (room ? 0 : 8)); run(false, false, core.x + core.w + g);
  if (step) { seg(true, inner.x, right(inner), core.y - g - step); seg(false, inner.y, bottom(inner), core.x - g - step + 8); }
  boxes.push({ x: core.x - 200, y: core.y - 200, w: core.w + 400, d: 200 - 22 }, { x: core.x - 220, y: core.y - 200, w: 200 - (room ? 0 : 10), d: core.d + 400 }, { x: core.x + core.w + 20, y: core.y - 200, w: 200, d: core.d + 400 });
  void layout;
  return { svg, boxes };
}

function titleBlock(p: Project, vb: Rect, o: PlanOptions, room: Room | undefined, cad: boolean) {
  const name = p.brief.name, h = 42, y = vb.y + vb.d - h - 10, x = vb.x + 10, w = vb.w - 20;
  const title = room ? `${room.name} 平面配置` : o.mep ? '機電點位疊圖' : cad ? '家具配置圖' : '平面配置圖';
  const cell = [name, title, `版次 ${o.version}`, `日期 ${o.date}`], share = [0.34, 0.26, 0.17, 0.23];
  let s = cad ? rect({ x: vb.x + 6, y: vb.y + 6, w: vb.w - 12, d: vb.d - 12 }, 'fill="none" stroke="#111" stroke-width="2"') : '';
  if (room) s += rect({ x: vb.x, y: y - 24, w: vb.w, d: 90 }, 'fill="#fff"');
  s += rect({ x, y, w, d: h }, `fill="#fff" stroke="${cad ? '#111' : '#b9ada0'}" stroke-width="1.4"`);
  let cx = x;
  const size = room ? 11 : 17;
  cell.forEach((t, k) => { const cw = w * share[k]; if (k) s += line(cx, y, cx, y + h, `stroke="${cad ? '#111' : '#b9ada0'}" stroke-width="1.2"`); s += text(cx + cw / 2, y + h / 2, t, Math.min(size, cw / (t.length * 0.85)), { fill: '#222', weight: k < 2 ? 700 : 400 }); cx += cw; });
  s += text(x, y - 13, `單位：公分${p.shell.estimated ? '　尺寸由照片推估，誤差 ±10%' : ''}　北方朝上`, room ? 8.5 : 12, { anchor: 'start', fill: '#555' });
  return s;
}

export const MEP: Record<MepKind, { name: string; color: string; mark: string }> = {
  outlet: { name: '插座', color: '#1b62b5', mark: '插' }, switch: { name: '開關', color: '#2c7a3f', mark: '開' }, light: { name: '燈', color: '#b36b00', mark: '燈' },
  sprinkler: { name: '灑水頭', color: '#c4161c', mark: '灑' }, water: { name: '給水', color: '#0b7f8f', mark: '水' }, drain: { name: '排水', color: '#5d6a70', mark: '排' },
  ac: { name: '冷氣排水', color: '#3b7fa8', mark: '冷' }, tel: { name: '網路電話', color: '#7a3ea8', mark: '網' }, tv: { name: '電視', color: '#a8328a', mark: '視' },
  panel: { name: '配電箱', color: '#111111', mark: '箱' }, safety: { name: '消防與廣播', color: '#8c1d1d', mark: '消' }, vent: { name: '換氣設備', color: '#4a5a30', mark: '氣' },
};

/** 機電符號。擠在一起的點往外推開並拉線，灑水頭畫出側向 60 的淨空範圍。 */
function mepLayer(p: Project, layout: Layout, vb: Rect) {
  const pts = p.mep ?? [], R = 8.5, placed: { x: number; y: number }[] = [];
  let s = '';
  for (const m of pts.filter(q => q.kind === 'sprinkler')) {
    const hit = layout.items.some(i => i.top > p.shell.height - 45 && overlap({ x: i.x - 60, y: i.y - 60, w: i.w + 120, d: i.d + 120 }, { x: m.x - 0.5, y: m.y - 0.5, w: 1, d: 1 }));
    s += `<circle cx="${n(m.x)}" cy="${n(m.y)}" r="60" fill="${hit ? '#c4161c' : 'none'}" fill-opacity="0.14" stroke="#c4161c" stroke-width="${hit ? 2.4 : 1}" stroke-dasharray="6 5"/>`;
    placed.push(m);
  }
  let lines = '', marks = '';
  for (const m of pts) {
    const st = MEP[m.kind]; let at = { x: m.x, y: m.y };
    if (m.kind !== 'sprinkler') {
      search: for (let r = 0; r <= 90; r += 6) for (let k = 0; k < 12; k++) { const a = (k * Math.PI) / 6, c = { x: m.x + r * Math.cos(a), y: m.y + r * Math.sin(a) }; if (!placed.some(q => Math.hypot(q.x - c.x, q.y - c.y) < 2 * R + 1)) { at = c; break search; } if (!r) break; }
      placed.push(at);
      if (at.x !== m.x || at.y !== m.y) lines += line(m.x, m.y, at.x, at.y, `stroke="${st.color}" stroke-width="1"`) + `<circle cx="${n(m.x)}" cy="${n(m.y)}" r="2" fill="${st.color}"/>`;
    }
    marks += `<g><circle cx="${n(at.x)}" cy="${n(at.y)}" r="${R}" fill="#fff" stroke="${st.color}" stroke-width="1.8"/>${text(at.x, at.y, st.mark, 10, { fill: st.color, weight: 700, haloW: 0 })}</g>`;
  }
  const used = (Object.keys(MEP) as MepKind[]).filter(k => pts.some(q => q.kind === k)), step = (vb.w - 40) / 6, y0 = vb.y + vb.d - 138;
  used.forEach((k, i) => { const x = vb.x + 24 + (i % 6) * step, y = y0 + Math.floor(i / 6) * 26; marks += `<circle cx="${n(x)}" cy="${n(y)}" r="${R}" fill="#fff" stroke="${MEP[k].color}" stroke-width="1.8"/>` + text(x, y, MEP[k].mark, 10, { fill: MEP[k].color, weight: 700, haloW: 0 }) + text(x + 14, y, `${MEP[k].name} ${pts.filter(q => q.kind === k).length}`, 12, { anchor: 'start', fill: '#222' }); });
  return s + lines + marks;
}

/** 人形比例尺，肩寬約 45、俯視 */
const human = (x: number, y: number, k: number) => `<g transform="translate(${n(x)} ${n(y)})"><ellipse rx="${n(62 * k)}" ry="${n(33 * k)}" fill="#9aa7b2"/><circle r="${n(26 * k)}" fill="#5f6d79"/></g>` + text(x, y + 20, '人肩寬 45', 9, { fill: '#5f6d79' });

function drawDoor(d: Door, color: string) {
  const s = doorWidth(d), at = `stroke="${color}" stroke-width="1.6" fill="none"`;
  if (d.type === 'sliding') return rect(d, `fill="#fff" stroke="${color}"`) + (isHorizontal(d) ? line(d.x, d.y + d.d / 2, d.x + s, d.y + d.d / 2, `${at} stroke-dasharray="6 4"`) : line(d.x + d.w / 2, d.y, d.x + d.w / 2, d.y + s, `${at} stroke-dasharray="6 4"`));
  const start = d.hinge === 'start';
  let hx: number, hy: number, ox: number, oy: number, ex: number, ey: number;
  if (isHorizontal(d)) {
    const y = d.swing === 'n' ? d.y : bottom(d), k = d.swing === 'n' ? -1 : 1;
    hx = start ? d.x : right(d); hy = y; ox = start ? right(d) : d.x; oy = y; ex = hx; ey = y + k * s;
  } else {
    const x = d.swing === 'w' ? d.x : right(d), k = d.swing === 'w' ? -1 : 1;
    hx = x; hy = start ? d.y : bottom(d); ox = x; oy = start ? bottom(d) : d.y; ex = x + k * s; ey = hy;
  }
  const cross = (ex - hx) * (oy - hy) - (ey - hy) * (ox - hx);
  return rect(d, 'fill="#fff"') + line(hx, hy, ex, ey, `stroke="${color}" stroke-width="3" fill="none"`) + `<path d="M${n(ex)} ${n(ey)}A${s} ${s} 0 0 ${cross > 0 ? 1 : 0} ${n(ox)} ${n(oy)}" ${at}/>`;
}

const shade = (hex: string, k: number) => {
  const v = parseInt(hex.slice(1), 16), f = (c: number) => Math.max(0, Math.min(255, Math.round(k > 0 ? c + (255 - c) * k : c * (1 + k))));
  return `#${[v >> 16, (v >> 8) & 255, v & 255].map(c => f(c).toString(16).padStart(2, '0')).join('')}`;
};

function drawItem(i: Item, style: PlanStyle): string {
  const cad = style === 'cad';
  const hex = /^#[0-9a-f]{6}$/i.test(i.color ?? '') ? i.color! : '#c9b79c';
  const stroke = cad ? (i.kind === 'cabinet' ? YEL : i.kind === 'fixture' ? '#111' : MAG) : style === 'clean' ? '#77736d' : shade(hex, -0.42);
  const fill = cad ? '#fff' : style === 'clean' ? shade(hex, 0.68) : shade(hex, 0.25);
  const { m, w, d } = orient(i);
  const S = `stroke="${stroke}" stroke-width="1.3"`, N = `${S} fill="none"`, F = `${S} fill="${fill}"`, L = `${S} fill="${cad ? '#fff' : shade(hex, style === 'clean' ? 0.85 : 0.5)}"`;
  const box = (x: number, y: number, a: number, b: number, at = F, r = 0) => a > 0 && b > 0 ? `<rect x="${n(x)}" y="${n(y)}" width="${n(a)}" height="${n(b)}" rx="${r}" ${at}/>` : '';
  let g = '';
  switch (i.model) {
    case 'rug': g = cad ? box(0, 0, w, d, `${N} stroke-dasharray="6 5"`) : box(0, 0, w, d, `fill="${shade('#e6e1d8', 0.2)}" stroke="#d2c9ba" stroke-width="1"`); break;
    case 'sofa': { const k = Math.max(1, Math.round((w - 32) / 60)); g = box(0, 0, w, d, F, 8) + box(0, 0, w, 22, F, 6) + box(0, 0, 16, d, F, 6) + box(w - 16, 0, 16, d, F, 6); for (let q = 0; q < k; q++) g += box(16 + (q * (w - 32)) / k, 22, (w - 32) / k, d - 26, L, 5); break; }
    case 'bed': g = box(0, 0, w, d, F, 4) + box(4, 8, w - 8, d - 12, L, 5) + [0, 1].map(k => box(10 + k * (w / 2 - 4), 13, w / 2 - 17, 32, L, 6)).join('') + line(4, d * 0.36, w - 4, d * 0.36, N) + line(4, d * 0.42, w - 4, d * 0.42, N); break;
    case 'loft': { g = box(0, 0, w, d, F, 2) + box(6, 6, w - 12, d - 12, L, 4) + box(14, 12, Math.min(w - 28, 60), 28, L, 6) + line(6, d - 6, w - 6, 6, `${N} stroke-dasharray="7 5" opacity="0.5"`); break; }
    case 'steps': { const k = 4; g = box(0, 0, w, d); if (i.w >= i.d) { const s = i.w / k; g = ''; for (let q = 0; q < k; q++) g += rect({ x: i.x + q * s, y: i.y, w: s, d: i.d }, F); } else { const s = i.d / k; g = ''; for (let q = 0; q < k; q++) g += rect({ x: i.x, y: i.y + q * s, w: i.w, d: s }, F); } return g; }
    case 'table': g = box(0, 0, w, d, F, 4); break;
    case 'desk': g = box(0, 0, w, d, F, 2) + box(w / 2 - 22, 6, 44, 5, L); break;
    case 'chair': g = box(2, 4, w - 4, d - 5, F, 7) + box(0, 0, w, 7, F, 3); break;
    case 'round': g = `<ellipse cx="${n(w / 2)}" cy="${n(d / 2)}" rx="${n(w / 2)}" ry="${n(d / 2)}" ${F}/>`; break;
    case 'tv': g = box(0, 0, w, d, `fill="${cad ? MAG : '#333'}"`); break;
    case 'wardrobe': { g = box(0, 0, w, d); const y = d / 2; g += line(4, y, w - 4, y, N); for (let q = 12; q < w - 6; q += 11) g += line(q - 2, 6, q + 2, d - 6, N); if (i.slidingDoor) g += box(0, d - 5, w / 2 + 3, 2.5, L) + box(w / 2 - 3, d - 2.5, w / 2 + 3, 2.5, L); break; }
    case 'cabinet': case 'upper': case 'bookcase': {
      const dash = i.model === 'upper' ? ' stroke-dasharray="6 4"' : '';
      const at = i.model === 'upper' ? `${N}${dash}` : F;
      g = box(0, 0, w, d, at) + (cad || i.toCeiling ? line(0, 0, w, d, `${N}${dash} opacity="${cad ? 1 : 0.35}"`) + line(w, 0, 0, d, `${N}${dash} opacity="${cad ? 1 : 0.35}"`) : ''); break;
    }
    case 'counter': g = box(0, 0, w, d) + box(14, 8, 52, 42, L, 5) + `<circle cx="40" cy="29" r="3" ${N}/>` + [0, 1].map(k => `<circle cx="${n(w - 60 + k * 34)}" cy="${n(d / 2)}" r="12" ${N}/>`).join(''); break;
    case 'hood': g = box(0, 0, w, d, `${N} stroke-dasharray="4 4"`); break;
    case 'fridge': g = box(0, 0, w, d, F, 3) + line(w / 2, d - 8, w / 2, d, N) + line(0, d - 8, w, d - 8, N); break;
    case 'toilet': g = box(0, 0, w, 20, F, 4) + `<ellipse cx="${n(w / 2)}" cy="${n(20 + (d - 22) / 2)}" rx="${n(Math.min(w / 2, 19))}" ry="${n((d - 22) / 2)}" ${F}/>`; break;
    case 'basin': g = box(0, 0, w, d) + `<ellipse cx="${n(w / 2)}" cy="${n(d / 2 + 4)}" rx="${n(w * 0.32)}" ry="${n(d * 0.27)}" ${L}/><circle cx="${n(w / 2)}" cy="9" r="3" ${N}/>`; break;
    case 'shower': g = box(0, 0, w, d, `${S} fill="${cad ? 'none' : '#b9d4de'}" fill-opacity="0.45"`) + `<circle cx="16" cy="16" r="8" ${N}/>` + line(0, 0, w, d, `${N} opacity="0.4"`); break;
    case 'washer': g = box(0, 0, w, d, F, 3) + `<circle cx="${n(w / 2)}" cy="${n(d / 2)}" r="${n(Math.min(w, d) * 0.33)}" ${N}/>`; break;
    case 'ac': g = box(0, 0, w, d) + `<circle cx="${n(w * 0.35)}" cy="${n(d / 2)}" r="${n(d * 0.36)}" ${N}/>`; break;
    case 'plant': g = `<circle cx="${n(w / 2)}" cy="${n(d / 2)}" r="${n(Math.min(w, d) / 2)}" fill="${cad ? 'none' : '#9db77f'}" ${S}/>`; break;
    default: g = box(0, 0, w, d);
  }
  return `<g transform="${m}">${g}</g>`;
}
