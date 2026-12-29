import { useEffect, useRef, useState } from 'preact/hooks';
import type { MepKind, Rect, RoomKind, Shell } from '../core/types';
import { bottom, isHorizontal, overlap, right, round, uid } from '../core/geometry';
import { app, useApp } from '../state';
import { MEP } from '../draw/plan';
import { images } from '../platform';
import { SAAS } from '../server';
import { grayOf, shrink } from '../render';
import { readTrace, applyTrace, buildTrace, rescale } from '../core/tracing';
import { tracePrompt } from '../ai';
import { Confirm, err, Field, Pick, Sheet, Tabs } from './kit';

type Tool = 'scale' | 'wall' | 'window' | 'door' | 'room' | 'column' | 'mep' | 'erase';
const TOOLS: [Tool, string][] = [['scale', '校正比例'], ['wall', '牆'], ['window', '窗'], ['door', '門'], ['room', '房間'], ['column', '柱'], ['mep', '機電點'], ['erase', '擦掉']];
const KIND: [RoomKind, string][] = [['living', '客廳'], ['dining', '餐廳'], ['kitchen', '廚房'], ['entry', '玄關'], ['hall', '走道'], ['bedroom', '臥室'], ['bath', '浴室'], ['study', '書房'], ['balcony', '陽台'], ['acdeck', '冷氣平台']];
const HELP: Record<Tool, string> = {
  mep: '選種類後點位置。灑水頭會拿來檢查到頂櫃，插座和開關會檢查有沒有被擋住。', scale: '點兩個已知距離的端點，例如一面標了尺寸的牆，再輸入實際公分數。',
  wall: '點牆的起點和終點，線會自動拉直並吸附到附近的牆。', window: '在牆上點窗的兩端。', door: '在牆上點門洞的兩端，再設定開門方向（到「配置」頁點門）。',
  room: '點房間的兩個對角。不是方的就多框幾次，名稱一樣會合併。', column: '點柱子的兩個對角。', erase: '點要擦掉的牆、窗、門、柱或房間。',
};

/** 吸附：先貼附近既有的牆邊，其次取 1 公分整數 */
export function snap(v: number, axis: 'x' | 'y', shell: Shell, tol: number): number {
  let best = Math.round(v), d = tol;
  for (const w of [...shell.walls, ...shell.columns]) for (const e of axis === 'x' ? [w.x, right(w)] : [w.y, bottom(w)]) if (Math.abs(e - v) < d) { d = Math.abs(e - v); best = e; }
  return best;
}

/** 兩點連成一段牆：取較長的方向，另一個方向拉直。牆厚置中。 */
export function wallFrom(a: [number, number], b: [number, number], t: number): Rect {
  const hz = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]);
  return hz ? { x: Math.min(a[0], b[0]), y: round(a[1] - t / 2), w: Math.abs(b[0] - a[0]), d: t } : { x: round(a[0] - t / 2), y: Math.min(a[1], b[1]), w: t, d: Math.abs(b[1] - a[1]) };
}
/** 開口要落在既有的牆上，厚度跟著牆 */
export function openingOn(shell: Shell, a: [number, number], b: [number, number]): Rect | null {
  const mid: Rect = { x: (a[0] + b[0]) / 2 - 12, y: (a[1] + b[1]) / 2 - 12, w: 24, d: 24 };
  const w = shell.walls.filter(q => overlap(q, mid)).sort((p, q) => Math.abs(p.x + p.w / 2 - mid.x) - Math.abs(q.x + q.w / 2 - mid.x))[0];
  if (!w) return null;
  if (isHorizontal(w)) { const x0 = Math.max(w.x, Math.min(a[0], b[0])), x1 = Math.min(right(w), Math.max(a[0], b[0])); return x1 - x0 > 20 ? { x: x0, y: w.y, w: x1 - x0, d: w.d } : null; }
  const y0 = Math.max(w.y, Math.min(a[1], b[1])), y1 = Math.min(bottom(w), Math.max(a[1], b[1])); return y1 - y0 > 20 ? { x: w.x, y: y0, w: w.w, d: y1 - y0 } : null;
}

export function Trace({ close }: { close: () => void }) {
  const a = useApp(), p = a.p, svg = useRef<SVGSVGElement>(null);
  const [tool, setTool] = useState<Tool>(p.base || p.shell.walls.length ? 'wall' : 'scale'), [pt, setPt] = useState<[number, number] | null>(null), [ends, setEnds] = useState<[number, number][] | null>(null);
  const [img, setImg] = useState(''), [thick, setThick] = useState('12'), [fresh, setFresh] = useState(true), [kind, setKind] = useState<RoomKind>('living'), [name, setName] = useState('客廳'), [cm, setCm] = useState(''), [zoom, setZoom] = useState(1), [mk, setMk] = useState<MepKind>('sprinkler');
  const key = `${p.id}:base`;
  useEffect(() => { let u = ''; void images.get(key).then(b => { if (b) { u = URL.createObjectURL(b); setImg(u); } }); return () => { if (u) URL.revokeObjectURL(u); }; }, [p.id, p.base?.w, p.base?.h]);

  const b = p.base, walls = p.shell.walls;
  const xs = [...walls, ...p.shell.columns, ...p.rooms.flatMap(r => r.rects)];
  const vb = b ? { x: -b.ox * b.scale, y: -b.oy * b.scale, w: b.w * b.scale, d: b.h * b.scale }
    : xs.length ? { x: Math.min(...xs.map(r => r.x)) - 60, y: Math.min(...xs.map(r => r.y)) - 60, w: Math.max(...xs.map(right)) - Math.min(...xs.map(r => r.x)) + 120, d: Math.max(...xs.map(bottom)) - Math.min(...xs.map(r => r.y)) + 120 }
      : { x: -50, y: -50, w: 1100, d: 1100 };
  const unit = vb.w / 340 / zoom;

  const upload = async (f: File[]) => {
    try {
      const s = await shrink(f[0], 2000);
      const kept = await images.put(key, s.blob);
      a.update(q => { q.base = { w: s.w, h: s.h, scale: 1000 / Math.max(s.w, s.h), ox: 0, oy: 0 }; q.shell.estimated = true; });
      setTool('scale'); setPt(null); setEnds(null);
      if (!kept) a.say('這個瀏覽器存不了底圖，關掉頁面後要重新上傳');
    } catch (e) { a.say(err(e)); }
  };

  const tap = (e: MouseEvent) => {
    const m = svg.current!.getScreenCTM(); if (!m) return;
    const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    let P: [number, number] = [q.x, q.y];
    if (tool === 'scale') { if (!b) return a.say('先上傳底圖'); const l = [...(ends && ends.length < 2 ? ends : []), P]; setEnds(l); return; }
    if (tool === 'erase') return erase(P);
    if (tool === 'mep') { a.update(s => { (s.mep ??= []).push({ id: uid('m'), kind: mk, x: Math.round(P[0]), y: Math.round(P[1]), label: MEP[mk].name }); }); return; }
    P = [snap(P[0], 'x', p.shell, unit * 10), snap(P[1], 'y', p.shell, unit * 10)];
    if (!pt) { setPt(P); return; }
    const box: Rect = { x: Math.min(pt[0], P[0]), y: Math.min(pt[1], P[1]), w: Math.abs(P[0] - pt[0]), d: Math.abs(P[1] - pt[1]) };
    setPt(null);
    if (tool === 'wall') {
      const w = wallFrom(pt, P, Math.max(3, Number(thick) || 12));
      if (Math.max(w.w, w.d) < 10) return a.say('太短了，再點一次');
      a.update(s => { s.shell.walls.push({ id: uid('w'), ...w, ...(fresh ? { isNew: true } : {}) }); });
    } else if (tool === 'window' || tool === 'door') {
      const o = openingOn(p.shell, pt, P);
      if (!o) return a.say('這裡沒有牆，先畫牆再開口');
      if (tool === 'window') a.update(s => { s.shell.windows.push({ id: uid('win'), ...o, sill: 90, head: Math.min(210, s.shell.height - 10) }); });
      else a.update(s => { s.draft.doors.push({ id: uid('d'), name: `門 ${s.draft.doors.length + 1}`, room: s.rooms.find(r => r.rects.some(q2 => overlap({ x: o.x - 5, y: o.y - 5, w: o.w + 10, d: o.d + 10 }, q2)))?.id ?? '', ...o, swing: isHorizontal(o) ? 's' : 'e', hinge: 'start', type: 'swing' }); });
    } else {
      if (box.w < 20 || box.d < 20) return a.say('範圍太小，再框一次');
      if (tool === 'column') a.update(s => { s.shell.columns.push(box); });
      else if (p.rooms.some(r => r.rects.some(q2 => { const o = overlap(q2, box); return o && o.w > 5 && o.d > 5; }))) a.say('和已經框好的房間重疊了');
      else a.update(s => { const r = s.rooms.find(x => x.name === name.trim()); if (r) r.rects.push(box); else s.rooms.push({ id: uid('r'), name: name.trim() || '房間', kind, rects: [box] }); });
    }
  };
  const erase = ([x, y]: [number, number]) => {
    const g = unit * 6, me: Rect = { x: x - g, y: y - g, w: 2 * g, d: 2 * g }, hit = (r: Rect) => !!overlap(r, me);
    const pt0 = p.mep?.find(m => Math.hypot(m.x - x, m.y - y) < unit * 12);
    if (pt0) return a.update(q => { q.mep = q.mep!.filter(m => m.id !== pt0.id); });
    const d = p.draft.doors.find(hit), w = p.shell.windows.find(hit), wl = walls.find(hit), c = p.shell.columns.findIndex(hit), r = p.rooms.find(q => q.rects.some(hit));
    if (d) a.update(q => { q.draft.doors = q.draft.doors.filter(z => z.id !== d.id); });
    else if (w) a.update(q => { q.shell.windows = q.shell.windows.filter(z => z.id !== w.id); });
    else if (wl) a.update(q => { q.shell.walls = q.shell.walls.filter(z => z.id !== wl.id); });
    else if (c >= 0) a.update(q => { q.shell.columns.splice(c, 1); });
    else if (r) a.update(q => { const z = q.rooms.find(k => k.id === r.id)!; z.rects = z.rects.filter(k => !hit(k)); if (!z.rects.length) q.rooms = q.rooms.filter(k => k !== z); });
  };
  const calibrate = () => {
    const n = Number(cm); if (!b || !ends || ends.length < 2 || !(n > 0)) return a.say('點兩個端點，再輸入公分數');
    const fit = !!rv && !rv.done && !p.draft.items.length, have = Math.hypot(ends[1][0] - ends[0][0], ends[1][1] - ends[0][1]); if (have < 1) return a.say('兩點太近');
    a.update(q => { const s = b.scale * (n / have); q.base = { ...b, scale: s, ox: b.ox, oy: b.oy }; if (fit) rescale(q, n / have); });
    setEnds(null); setCm(''); setTool('wall');
    if (fit) a.say('比例改好了，描好的牆和房間一起縮放了'); else if (walls.length) a.say('比例改了，先前描的牆不會跟著縮放，請對一下');
  };
  const [busy, setBusy] = useState(false), rv = p.review;
  const auto = async () => {
    if (!b || !a.ai || busy) return;
    setBusy(true);
    try {
      const f = await images.get(key); if (!f) throw new Error('這台裝置上沒有底圖，請重新上傳');
      const id = p.id, said = readTrace(await a.ai.json(tracePrompt, [f]));
      if (said.walls.length < 4 || !said.rooms.length) throw new Error('這張圖讀不出牆和房間。換一張正面、清楚的平面圖，或用下面的工具自己描');
      const t = buildTrace(said, { w: b.w, h: b.h }, await grayOf(f), b.scale);
      if (app.p.id !== id) return;
      a.update(q => { applyTrace(q, t); q.review!.at = new Date().toISOString(); });
      setTool(t.scaled ? 'wall' : 'scale'); setPt(null); setEnds(null);
    } catch (e) { a.say(err(e)); }
    setBusy(false);
  };
  const left = rv?.notes.filter(n => !n.ok).length ?? 0;
  const mark = (q: [number, number], c: string) => <circle cx={q[0]} cy={q[1]} r={unit * 4} fill={c} stroke="#fff" stroke-width={unit} />;
  return <Sheet title="平面描圖" onClose={close} wide>
    <div class="btns"><Pick label={b ? '換底圖' : '上傳平面圖'} primary={!b} onPick={upload} /><button type="button" disabled={!a.canUndo} onClick={() => a.undo()}>復原</button>
      <button type="button" onClick={() => setZoom(zoom >= 4 ? 1 : zoom * 2)}>放大 {zoom}×</button></div>
    {b && a.ai?.canSee && <div class="btns">{walls.length ? <Confirm ask="會換掉目前的牆、門窗、房間和家具，確定" onYes={() => void auto()}>{busy ? '讀圖中…' : '重新自動描圖'}</Confirm> : <button type="button" class="primary" disabled={busy} onClick={() => void auto()}>{busy ? '讀圖中，通常要一兩分鐘…' : '自動描圖'}</button>}</div>}
    {b && !a.ai && a.aiReady && !walls.length && <p class="note">自動描圖要在 Claude 裡打開這一頁才能用，這裡可以用下面的工具自己描。</p>}
    {rv && !rv.done && <div class="panel plain review"><b>自動描好了，請核對</b>
      <p class="hint">深色是描出來的牆，疊在原圖上。對一下牆有沒有蓋準、門窗有沒有漏，錯的擦掉重畫。</p>
      {rv.notes.map((n, i) => <label class="check" key={i}><input type="checkbox" checked={n.ok} onChange={() => a.update(q => { q.review!.notes[i].ok = !n.ok; })} />{n.text}</label>)}
      <button type="button" class="primary" disabled={!!left} onClick={() => { a.update(q => { q.review!.done = true; }); a.say('核對好了，可以到「配置」頁自動排家具'); }}>{left ? `還有 ${left} 件要看` : '都核對過了'}</button></div>}
    {b && !img && <p class="note warn">{SAAS ? '底圖讀不到，描好的牆都還在。' : '底圖只存在當初上傳的那台裝置；描好的牆都還在。'}</p>}
    <Tabs label="描圖工具" value={tool} options={TOOLS} onChange={t => { setTool(t); setPt(null); setEnds(null); }} />
    <p class="hint">{HELP[tool]}</p>
    <div class="trace"><svg ref={svg} viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.d}`} style={{ width: `${zoom * 100}%` }} onClick={tap}>
      <rect x={vb.x} y={vb.y} width={vb.w} height={vb.d} fill="#fff" />
      {img && b && <image href={img} x={vb.x} y={vb.y} width={vb.w} height={vb.d} opacity="0.6" />}
      {p.rooms.flatMap(r => r.rects.map((q, i) => <g key={r.id + i}><rect x={q.x} y={q.y} width={q.w} height={q.d} fill="#2b6cb0" fill-opacity="0.1" stroke="#2b6cb0" stroke-width={unit * 0.6} />{i === 0 && <text x={q.x + q.w / 2} y={q.y + q.d / 2} font-size={unit * 12} text-anchor="middle" fill="#1d4f86">{r.name}</text>}</g>))}
      {walls.map(w => <rect key={w.id} x={w.x} y={w.y} width={w.w} height={w.d} fill={w.isNew ? '#b0552f' : '#333'} fill-opacity="0.8" />)}
      {p.shell.columns.map((c, i) => <rect key={i} x={c.x} y={c.y} width={c.w} height={c.d} fill="#666" />)}
      {p.shell.windows.map(w => <rect key={w.id} x={w.x} y={w.y} width={w.w} height={w.d} fill="#9cc7ee" stroke="#2b6cb0" stroke-width={unit * 0.6} />)}
      {p.draft.doors.map(w => <rect key={w.id} x={w.x} y={w.y} width={w.w} height={w.d} fill="#fff" stroke="#b0552f" stroke-width={unit} />)}
      {p.mep?.map(m => <circle key={m.id} cx={m.x} cy={m.y} r={unit * 4} fill={MEP[m.kind].color} stroke="#fff" stroke-width={unit * 0.6} />)}
      {pt && mark(pt, '#d22')}{ends?.map((q, i) => <g key={i}>{mark(q, '#d22')}</g>)}
      {ends?.length === 2 && <line x1={ends[0][0]} y1={ends[0][1]} x2={ends[1][0]} y2={ends[1][1]} stroke="#d22" stroke-width={unit * 1.5} />}
    </svg></div>
    {tool === 'scale' && <form class="add" onSubmit={(e: Event) => { e.preventDefault(); calibrate(); }}><input inputMode="decimal" aria-label="兩點實際距離" placeholder="兩點實際距離（公分）" value={cm} onInput={(e: Event) => setCm((e.target as HTMLInputElement).value)} /><button type="submit">校正</button></form>}
    {tool === 'wall' && <div class="grid2"><Field label="牆厚" type="number" unit="公分" value={thick} onChange={setThick} /><label class="check"><input type="checkbox" checked={fresh} onChange={() => setFresh(!fresh)} />新作的牆（會算進預算）</label></div>}
    {tool === 'mep' && <label class="field"><span>種類</span><select value={mk} onChange={(e: Event) => setMk((e.target as HTMLSelectElement).value as MepKind)}>{(Object.keys(MEP) as MepKind[]).map(k => <option key={k} value={k}>{MEP[k].name}</option>)}</select></label>}
    {tool === 'room' && <div class="grid2"><label class="field"><span>種類</span><select value={kind} onChange={(e: Event) => { const k = (e.target as HTMLSelectElement).value as RoomKind; setKind(k); setName(KIND.find(x => x[0] === k)![1]); }}>{KIND.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label><Field label="名稱" value={name} onChange={setName} /></div>}
    <label class="check"><input type="checkbox" checked={p.shell.estimated} onChange={() => app.update(q => { q.shell.estimated = !q.shell.estimated; })} />尺寸由照片推估（圖上標 ±10%）</label>
  </Sheet>;
}
