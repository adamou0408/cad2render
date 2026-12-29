import type { CabinetSection, Item, Layout, Project, Rect, Room, Side } from '../core/types';
import { bottom, bounds, isHorizontal, overlap, right, roomOf, round, faceSize } from '../core/geometry';
import { esc, Labels, line, rect, svgDoc, text } from './svg';

const DIR: Record<Side, string> = { n: '北', e: '東', s: '南', w: '西' };

export interface ElevationRef { id: string; room: string; side: Side; title: string; deps: string[] }

export function listElevations(p: Project, layout: Layout): ElevationRef[] {
  const out: ElevationRef[] = [];
  for (const r of p.rooms) for (const side of ['n', 'e', 's', 'w'] as Side[]) {
    const its = wallItems(p, layout, r, side);
    const cabs = its.filter(i => i.kind === 'cabinet');
    if (!cabs.length) continue;
    const what = cabs.length === 1 ? cabs[0].name : `${r.name}${DIR[side]}牆`;
    out.push({ id: `${r.id}-${side}`, room: r.id, side, title: `${what}立面（從${r.name}往${DIR[side]}看）`, deps: its.map(i => i.id) });
  }
  return out;
}

function wallItems(p: Project, layout: Layout, r: Room, side: Side): Item[] {
  return layout.items.filter(i => i.back === side && !i.under && i.model !== 'chair' && roomOf(i, p.rooms)?.id === r.id);
}

/** 沿牆座標：u 從觀看者左邊算起 */
function toU(side: Side, r: Rect, ext: Rect): [number, number] {
  switch (side) {
    case 'n': return [r.x - ext.x, right(r) - ext.x];
    case 's': return [right(ext) - right(r), right(ext) - r.x];
    case 'e': return [r.y - ext.y, bottom(r) - ext.y];
    case 'w': return [bottom(ext) - bottom(r), bottom(ext) - r.y];
  }
}

const TYPE_FILL: Record<CabinetSection['type'], string> = { door: '#e3cda9', open: '#fdfaf4', drawer: '#d9bf95', hanging: '#efe2ca', shelf: '#f6ecd9' };

/** 畫一個櫃體的內部分格；(x0, H - z) 為圖面座標 */
function drawSections(cab: Item, secs: CabinetSection[], x0: number, H: number, labels: Labels, size: number) {
  let s = '';
  const width = faceSize(cab).width;
  for (const c of secs) {
    const b: Rect = { x: x0 + c.u, y: H - c.z1, w: c.w, d: c.z1 - c.z0 };
    s += rect(b, `fill="${TYPE_FILL[c.type]}" stroke="#6b5232" stroke-width="1.2"`);
    if (c.type === 'door') {
      const k = Math.max(1, Math.round(c.w / 48));
      for (let q = 1; q < k; q++) s += line(b.x + (q * c.w) / k, b.y, b.x + (q * c.w) / k, b.y + b.d, 'stroke="#6b5232" stroke-width="0.8"');
    }
    if (c.type === 'drawer') { const k = Math.max(2, Math.round((c.z1 - c.z0) / 30)); for (let q = 1; q < k; q++) s += line(b.x, b.y + (q * b.d) / k, b.x + b.w, b.y + (q * b.d) / k, 'stroke="#6b5232" stroke-width="0.8"'); }
    if (c.type === 'shelf' && b.d > 90) for (let z = 40; z < b.d - 20; z += 40) s += line(b.x, b.y + z, b.x + b.w, b.y + z, 'stroke="#6b5232" stroke-width="0.8" stroke-dasharray="5 3"');
    if (c.type === 'hanging') s += line(b.x + 4, b.y + 8, b.x + b.w - 4, b.y + 8, 'stroke="#555" stroke-width="2.4"');
    if (c.led) s += line(b.x + 3, b.y + 2.5, b.x + b.w - 3, b.y + 2.5, 'stroke="#f0a500" stroke-width="3"');
    if (c.device === 'robot') s += rect({ x: b.x + b.w / 2 - 17, y: b.y + b.d - 9, w: 34, d: 9 }, 'fill="#ddd" stroke="#555"') + rect({ x: b.x + b.w / 2 - 14, y: b.y + b.d - 42, w: 28, d: 33 }, 'fill="#eee" stroke="#555"');
    if (c.device === 'vacuum') s += line(b.x + b.w * 0.3, b.y + b.d - 6, b.x + b.w * 0.3, b.y + 12, 'stroke="#777" stroke-width="5"') + rect({ x: b.x + b.w * 0.3 - 12, y: b.y + b.d - 8, w: 24, d: 8 }, 'fill="#bbb" stroke="#555"');
    if (c.outlet !== undefined) {
      const ox = b.x + b.w - 14, oy = H - c.outlet;
      s += rect({ x: ox - 5, y: oy - 4, w: 10, d: 8 }, 'fill="#fff" stroke="#d22" stroke-width="1.6"');
      labels.reserve({ x: ox - 6, y: oy - 5, w: 12, d: 10 });
      labels.add({ x: ox - 32, y: oy - 13, w: 40, d: 8 }, `插座 FL+${c.outlet}`, '', size * 0.72, { color: '#c11', min: 4 });
    }
  }
  if (!secs.length) s += rect({ x: x0, y: H - cab.top, w: width, d: cab.top - cab.z }, 'fill="#e3cda9" stroke="#6b5232" stroke-width="1.2"');
  for (const c of [...secs].sort((a, b) => (a.z1 - a.z0) - (b.z1 - b.z0)))
    labels.add({ x: x0 + c.u, y: H - c.z1, w: c.w, d: c.z1 - c.z0 }, c.use, `${round(c.w)}×${round(c.z1 - c.z0)}`, size, { min: size * 0.55 });
  return s;
}

export interface Sheet { svg: string; w: number; h: number; overlaps: string[]; missed: string[] }
const finish = (vb: Rect, body: string, labels: Labels[], px: number): Sheet => {
  const overlaps: string[] = [];
  for (const l of labels) { const r = l.placed.filter(q => q.text); r.forEach((q, k) => r.slice(k + 1).forEach(z => { if (overlap(q.box, z.box)) overlaps.push(`${q.text} / ${z.text}`); })); }
  return { svg: svgDoc(vb, body, '#fff'), w: Math.round(vb.w * px), h: Math.round(vb.d * px), overlaps, missed: labels.flatMap(l => l.missed) };
};

export function drawElevation(p: Project, layout: Layout, ref: ElevationRef, version: string, date: string): Sheet {
  const room = p.rooms.find(r => r.id === ref.room)!, H = p.shell.height, side = ref.side;
  const its = wallItems(p, layout, room, side);
  const ext = bounds([...its, bounds(room.rects)]);
  const hz = side === 'n' || side === 's';
  const len = hz ? ext.w : ext.d;
  const vb: Rect = { x: -80, y: -62, w: Math.max(len + 120, 380), d: H + 168 };
  const labels = new Labels(vb, '#3b2d1c');
  let b = rect({ x: 0, y: 0, w: len, d: H }, 'fill="#faf8f4" stroke="#333" stroke-width="2"');
  const edge = side === 'n' ? ext.y : side === 's' ? bottom(ext) : side === 'e' ? right(ext) : ext.x;
  const onWall = (r: Rect) => (isHorizontal(r) === hz) && Math.min(...(hz ? [Math.abs(r.y - edge), Math.abs(bottom(r) - edge)] : [Math.abs(r.x - edge), Math.abs(right(r) - edge)])) < 6 && !!overlap(hz ? { x: ext.x, y: -1e4, w: ext.w, d: 2e4 } : { x: -1e4, y: ext.y, w: 2e4, d: ext.d }, r);
  for (const w of p.shell.windows.filter(onWall)) {
    const [u0, u1] = toU(side, w, ext), box = { x: Math.max(0, u0), y: H - w.head, w: Math.min(len, u1) - Math.max(0, u0), d: w.head - w.sill };
    b += rect(box, 'fill="#e2eff7" stroke="#2b6cb0" stroke-width="1.6"') + line(box.x + box.w / 2, box.y, box.x + box.w / 2, box.y + box.d, 'stroke="#2b6cb0"');
    labels.add({ x: box.x, y: box.y, w: box.w, d: 24 }, `窗 ${round(u1 - u0)}×${w.head - w.sill}`, `窗台 FL+${w.sill}`, 9, { color: '#2b6cb0' });
  }
  const marks = new Set<number>([0, len]), heights = new Set<number>([0, H]);
  for (const d of layout.doors.filter(onWall)) {
    const [u0, u1] = toU(side, d, ext), box = { x: u0, y: H - 210, w: u1 - u0, d: 210 };
    marks.add(u0).add(u1);
    b += rect(box, 'fill="#fff" stroke="#555" stroke-width="1.6"') + line(box.x, box.y, box.x + box.w, box.y + box.d / 2, 'stroke="#bbb"') + line(box.x + box.w, box.y + box.d / 2, box.x, box.y + box.d, 'stroke="#bbb"');
    labels.add(box, d.name, `${round(u1 - u0)}×210`, 10, { color: '#444' });
  }
  const depth = (i: Item) => side === 'n' ? i.y - edge : side === 's' ? edge - bottom(i) : side === 'e' ? edge - right(i) : i.x - edge;
  for (const i of [...its].sort((a, c) => depth(c) - depth(a) || Number(c.kind === 'cabinet') - Number(a.kind === 'cabinet'))) {
    const [u0, u1] = toU(side, i, ext);
    marks.add(u0).add(u1);
    if (i.kind === 'cabinet') {
      const secs = layout.sections.filter(s => s.cabinet === i.id);
      b += drawSections(i, secs, u0, H, labels, 10.5);
      if (!secs.length) labels.add({ x: u0, y: H - i.top, w: u1 - u0, d: i.top - i.z }, i.name, `深 ${round(faceSize(i).depth)}`, 10.5);
      secs.forEach(s => { heights.add(s.z0).add(s.z1); marks.add(u0 + s.u).add(u0 + s.u + s.w); });
      heights.add(i.z).add(i.top);
    } else {
      const box = { x: u0, y: H - i.top, w: u1 - u0, d: i.top - i.z };
      b += rect(box, 'fill="#e9e7e3" stroke="#666" stroke-width="1.4"');
      labels.add(box, i.name, `${round(u1 - u0)} 寬・頂 FL+${round(i.top)}`, 9.5, { color: '#444' });
      heights.add(i.top);
    }
  }
  b += line(-10, H, len + 10, H, 'stroke="#111" stroke-width="3"');
  b += labels.svg + chains([...marks], [...heights], len, H);
  b += head(vb, ref.title, `${p.brief.name}　版次 ${version}　日期 ${date}　單位：公分　天花板 FL+${H}`);
  const cabs = its.filter(i => i.kind === 'cabinet');
  b += text(vb.x + 12, H + 88, cabs.map(c => `${c.name} ${round(faceSize(c).width)} 寬 × ${round(faceSize(c).depth)} 深`).join('　'), Math.min(10, (vb.w - 24) / (cabs.length * 15)), { anchor: 'start', fill: '#444' });
  return finish(vb, b, [labels], 2.6);
}

function chains(us: number[], zs: number[], len: number, H: number) {
  const at = 'stroke="#555" stroke-width="1" fill="none"';
  const uniq = (a: number[], gap: number) => a.sort((x, y) => x - y).filter((v, k, l) => !k || v - l[k - 1] > gap);
  let s = '';
  const u = uniq(us, 1.5), z = uniq(zs, 1.5);
  u.forEach((v, k) => { s += line(v, H + 14, v, H + 26, at); if (k) { const w = v - u[k - 1]; s += line(u[k - 1], H + 20, v, H + 20, at) + text((v + u[k - 1]) / 2, H + (w < 22 && k % 2 ? 42 : 32), String(round(w)), w < 16 ? 7 : 9.5); } });
  s += line(0, H + 54, len, H + 54, at) + line(0, H + 49, 0, H + 59, at) + line(len, H + 49, len, H + 59, at) + text(len / 2, H + 64, `總長 ${round(len)}`, 9.5);
  let last = Infinity;
  z.forEach((v, k) => {
    const y = H - v;
    s += line(-26, y, -8, y, at);
    const ty = Math.min(y, last - 9); last = ty;
    s += text(-30, ty, `FL+${round(v)}`, 7.6, { anchor: 'end' });
    if (k && v - z[k - 1] > 14) s += text(-15, H - (v + z[k - 1]) / 2, String(round(v - z[k - 1])), 8.5, { rot: -90 });
  });
  return s + line(-20, 0, -20, H, at);
}

const head = (vb: Rect, title: string, sub: string) =>
  text(vb.x + 12, vb.y + 20, title, Math.min(17, (vb.w - 24) / (title.length * 0.95)), { anchor: 'start', weight: 700 }) + text(vb.x + 12, vb.y + 41, sub, Math.min(9.5, (vb.w - 24) / (sub.length * 0.8)), { anchor: 'start', fill: '#555' });

export interface Capacity { id: string; name: string; hanging: number; shelf: number; closed: number; open: number }

/** 每個櫃體的可用收納量：吊掛桿長（公分）與容積（公升） */
export function capacity(layout: Layout): Capacity[] {
  return layout.items.filter(i => i.kind === 'cabinet' && layout.sections.some(s => s.cabinet === i.id)).map(i => {
    const inner = Math.max(0, faceSize(i).depth - 2), secs = layout.sections.filter(s => s.cabinet === i.id);
    const vol = (t: CabinetSection['type'][]) => Math.round(secs.filter(s => t.includes(s.type) && !s.device).reduce((a, s) => a + (s.w * (s.z1 - s.z0) * inner) / 1000, 0));
    return { id: i.id, name: i.name, hanging: Math.round(secs.filter(s => s.type === 'hanging').reduce((a, s) => a + s.w, 0)), shelf: vol(['shelf', 'drawer']), closed: vol(['door']), open: vol(['open']) };
  });
}

/** 收納分配圖：每個櫃體一格一格寫用途 */
export function drawStorage(p: Project, layout: Layout, version: string, date: string): Sheet {
  const cabs = layout.items.filter(i => i.kind === 'cabinet' && layout.sections.some(s => s.cabinet === i.id)), H = p.shell.height;
  const caps = capacity(layout);
  const maxW = 760, gap = 42;
  const pos: { c: Item; x: number; row: number }[] = [];
  let x = 0, row = 0;
  for (const c of cabs) { const w = faceSize(c).width; const slot = Math.max(w, 90); if (x && x + slot > maxW) { x = 0; row++; } pos.push({ c, x, row }); x += slot + gap; }
  const rowH = H + 88, vb: Rect = { x: -24, y: -66, w: maxW + 48, d: (row + 1) * rowH + 84 };
  const labels = new Labels(vb, '#3b2d1c');
  let b = '';
  for (const { c, x, row } of pos) {
    const cap = caps.find(k => k.id === c.id)!, inside = new Labels({ x: x - 12, y: -10, w: faceSize(c).width + 24, d: H + 20 }, '#3b2d1c');
    const body = drawSections(c, layout.sections.filter(s => s.cabinet === c.id), x, H, inside, 11);
    b += `<g transform="translate(0 ${row * rowH})">${body}${inside.svg}${line(x - 4, H, x + faceSize(c).width + 4, H, 'stroke="#111" stroke-width="2.5"')}${text(x, H + 17, c.name, 12.5, { anchor: 'start', weight: 700 })}${text(x, H + 33, `${round(faceSize(c).width)}×${round(faceSize(c).depth)}`, 9.5, { anchor: 'start' })}${text(x, H + 47, [cap.hanging ? `吊掛 ${cap.hanging} cm` : '', `容積 ${cap.shelf + cap.closed + cap.open} L`].filter(Boolean).join('、'), 9, { anchor: 'start', fill: '#666' })}</g>`;
    labels.missed.push(...inside.missed);
  }
  const sum = caps.reduce((a, k) => ({ h: a.h + k.hanging, v: a.v + k.shelf + k.closed + k.open }), { h: 0, v: 0 });
  b += head(vb, '收納分配圖', `${p.brief.name}　版次 ${version}　日期 ${date}`) + text(-12, vb.y + vb.d - 20, `合計：吊掛 ${sum.h} cm，層板、抽屜與門櫃容積 ${sum.v.toLocaleString()} L（扣掉背板與門片約 2 公分，不含吊衣區與放機器的格子）`, 11, { anchor: 'start' });
  return finish(vb, b, [labels], 1.55);
}

/** 剖面：從南往北看，切在 y 這條線 */
export function drawSection(p: Project, layout: Layout, version: string, date: string): Sheet {
  const H = p.shell.height;
  const lofts = layout.items.filter(i => i.model === 'loft');
  const y = lofts.length ? lofts[0].y + lofts[0].d * 0.6 : bounds(p.rooms.flatMap(r => r.rects)).y + 150;
  const cut: Rect = { x: -1e4, y: y - 45, w: 2e4, d: 90 };
  const rooms = p.rooms.flatMap(r => r.rects.filter(q => y > q.y && y < bottom(q)).map(q => ({ r, q })));
  const ext = bounds(rooms.map(r => r.q));
  const vb: Rect = { x: ext.x - 92, y: -64, w: ext.w + 130, d: H + 130 };
  const labels = new Labels(vb, '#333');
  let b = rect({ x: ext.x - 15, y: 0, w: ext.w + 30, d: H }, 'fill="#8d9196"');
  for (const { r, q } of rooms) b += rect({ x: q.x, y: 0, w: q.w, d: H }, 'fill="#fff"') + rect({ x: q.x, y: 0, w: q.w, d: 30 }, 'fill="#eef3f6"') + rect({ x: q.x, y: 30, w: q.w, d: 120 }, 'fill="#faf5ea"') + text(q.x + q.w / 2, H + 18, `${r.name} ${round(q.w)}`, 12, { weight: 700 });
  const seen = layout.items.filter(i => overlap(i, cut) && i.model !== 'rug' && rooms.some(({ q }) => overlap(i, q))).sort((a, c) => a.y - c.y);
  // 完全被前面物件擋住的不畫
  const front = seen.filter((i, k) => !seen.slice(k + 1).some(f => f.x <= i.x && right(f) >= right(i) && f.z <= i.z && f.top >= i.top));
  for (const i of front) {
    const box = { x: i.x, y: H - i.top, w: i.w, d: i.top - i.z };
    b += rect(box, `fill="${i.kind === 'cabinet' ? '#e3cda9' : i.model === 'loft' ? '#d9c6a4' : '#dddad4'}" stroke="#555" stroke-width="1.2"`);
    labels.add(box, i.name, `頂 ${round(i.top)}`, 10, { min: 6.5 });
    if (i.model === 'loft') labels.add({ x: i.x, y: H - i.z, w: i.w, d: i.z }, `床下淨高 ${round(i.z)}`, '', 9.5, { color: '#2b6cb0' });
  }
  for (const [z, t] of [[210, '日常高度 0–210'], [330, '門上櫃、頂櫃 210–330'], [H, `管線 330–${H}`]] as const)
    b += line(ext.x - 15, H - z, right(ext) + 15, H - z, 'stroke="#c9733a" stroke-width="1" stroke-dasharray="7 5"') + text(ext.x - 20, H - z + 8, `FL+${z}`, 8.5, { anchor: 'end', fill: '#a4541f' }) + `<title>${esc(t)}</title>`;
  b += labels.svg + head(vb, `剖面圖（切在 y=${round(y, 0)}，由南往北看）`, `${p.brief.name}　版次 ${version}　日期 ${date}　0–210 日常、210–330 門上櫃與頂櫃、330 以上留給管線`);
  b += line(ext.x - 15, H, right(ext) + 15, H, 'stroke="#111" stroke-width="3"');
  return finish(vb, b, [labels], 1.7);
}
