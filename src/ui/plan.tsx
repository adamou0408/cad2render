import { useMemo, useRef, useState } from 'preact/hooks';
import type { Check, Door, Item, Layout, Model, Side, Version } from '../core/types';
import { autoFix, costsOf, runChecks, summary } from '../core/checks';
import { applyOps, diff, flipHinge, lockedIds, nextNo } from '../core/edit';
import { clone, doorWidth, isHorizontal, opposite, round, today, uid } from '../core/geometry';
import { drawPlan } from '../draw/plan';
import { app, useApp, versionLabel } from '../state';
import { NoPlan, planSteps, type Plan as AutoPlan, type Program } from '../core/autolayout';
import { programPrompt, readPrograms, chatPrompt, readProposal, toConstraint, type Proposal } from '../ai';
import { Confirm, err, Field, Section, Sheet } from './kit';

const MARK: Record<Check['status'], string> = { fail: '不合格', warn: '代價', manual: '待確認', pass: '通過' };
const ORDER = { fail: 0, manual: 1, warn: 2, pass: 3 };
export const Svg = ({ html, label }: { html: string; label: string }) => <div class="svg" role="img" aria-label={label} dangerouslySetInnerHTML={{ __html: html }} />;

const PRESET: [string, Model, number, number, number][] = [['床', 'bed', 152, 188, 50], ['沙發', 'sofa', 210, 90, 80], ['書桌', 'desk', 120, 60, 75], ['餐桌', 'table', 160, 80, 75], ['椅子', 'chair', 46, 52, 80], ['衣櫃', 'wardrobe', 120, 60, 240], ['高櫃', 'cabinet', 100, 45, 240], ['書櫃', 'bookcase', 80, 35, 200], ['冰箱', 'fridge', 65, 65, 180], ['廚具', 'counter', 210, 60, 86], ['架高床', 'loft', 107, 248, 150], ['馬桶', 'toilet', 46, 62, 75], ['浴櫃', 'basin', 75, 60, 85], ['淋浴區', 'shower', 90, 90, 200], ['其他', 'box', 60, 60, 75]];

/** 套用動作並把被擋下的原因告訴使用者 */
const act = (ops: Parameters<typeof applyOps>[1], tag = '') => {
  const r = applyOps(app.p.draft, ops, app.p.constraints);
  if (r.rejected.length) app.say(r.rejected[0]);
  if (r.rejected.length < ops.length) app.update(p => { p.draft = r.layout; }, tag);
};

export function Plan() {
  const a = useApp(), p = a.p, box = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1), [adding, setAdding] = useState(false), [only, setOnly] = useState(true);
  const checks = useMemo(() => runChecks(p, p.draft), [p]);
  const s = summary(checks), locked = useMemo(() => lockedIds(p.constraints), [p]);
  const flags = useMemo(() => { const f: Record<string, 'fail' | 'warn'> = {}; for (const c of checks) if (c.status === 'fail') for (const t of c.targets) f[t] = 'fail'; return f; }, [checks]);
  const plan = useMemo(() => drawPlan(p, p.draft, { style: 'clean', version: '', date: '', bare: true, selected: a.selected ?? undefined, flags }).svg, [p, a.selected, flags]);
  const item = p.draft.items.find(i => i.id === a.selected), door = p.draft.doors.find(d => d.id === a.selected);

  // 點選；選到之後可拖曳
  const drag = useRef<{ id: string; x: number; y: number; k: number; g: SVGGElement[]; moved: boolean } | null>(null);
  /** 這次點擊是拖曳的一部分，不要當成改選 */
  const mine = useRef(false);
  const idAt = (e: Event) => (e.target as Element).closest<SVGGElement>('[data-id]')?.dataset.id ?? null;
  const down = (e: PointerEvent) => {
    const id = idAt(e); if (!id || id !== a.selected || !item) return;
    const svg = box.current!.querySelector('svg')!, m = svg.getScreenCTM(); if (!m) return;
    if (locked.has(id)) return a.say(`${item.name}是不可動的`);
    e.preventDefault(); mine.current = true; box.current!.setPointerCapture(e.pointerId);
    const own = [...svg.querySelectorAll<SVGGElement>(`[data-id="${CSS.escape(id)}"]`)];
    drag.current = { id, x: e.clientX, y: e.clientY, k: 1 / m.a, g: own, moved: false };
  };
  const move = (e: PointerEvent) => { const d = drag.current; if (!d) return; const dx = (e.clientX - d.x) * d.k, dy = (e.clientY - d.y) * d.k; if (Math.hypot(dx, dy) > 3) d.moved = true; d.g.forEach(g => g.setAttribute('transform', `translate(${dx} ${dy})`)); };
  const up = (e: PointerEvent) => { const d = drag.current; drag.current = null; if (!d || !item) return; d.g.forEach(g => g.removeAttribute('transform')); if (d.moved) act([{ op: 'move', id: d.id, x: Math.round(item.x + (e.clientX - d.x) * d.k), y: Math.round(item.y + (e.clientY - d.y) * d.k) }]); };

  const fix = () => {
    const r = autoFix(p, p.draft, locked);
    if (!r.moved.length) return a.say('找不到只靠挪動就能改善的位置，要改尺寸或換做法');
    const names = r.moved.map(id => p.draft.items.find(i => i.id === id)?.name).join('、');
    a.update(q => { q.draft = r.layout; }); a.say(`挪了${names}，不滿意可以復原`);
  };
  const shown = [...checks].filter(c => !only || c.status !== 'pass').sort((x, y) => ORDER[x.status] - ORDER[y.status]);

  if (!p.rooms.length) return <Section title="還沒有平面"><p class="empty">先到「案子」的「平面與牆」描好牆和房間，再回來放家具。</p></Section>;
  return <>
    <div class="planbar"><b>{versionLabel(p).text}</b><span class="grow" /><button type="button" disabled={!a.canUndo} onClick={() => a.undo()}>復原</button><button type="button" onClick={() => setZoom(zoom >= 3 ? 1 : zoom + 1)}>{zoom}×</button><button type="button" onClick={() => setAdding(true)}>新增</button></div>
    <div class={a.selected ? 'plan has' : 'plan'} ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current?.g.forEach(g => g.removeAttribute('transform')); drag.current = null; }} onClick={(e: MouseEvent) => { if (mine.current) { mine.current = false; return; } const id = idAt(e); if (id !== a.selected) a.select(id); }}>
      <style>{a.selected ? `.plan [data-id="${CSS.escape(a.selected)}"]{touch-action:none;cursor:move}` : ''}</style>
      <div style={{ width: `${zoom * 100}%` }}><Svg html={plan} label="平面配置，點家具可以修改" /></div>
    </div>
    {!item && !door && <p class="hint center">點一件家具或一扇門來修改，選到後可以拖曳。</p>}
    {item && <ItemPanel i={item} locked={locked.has(item.id)} />}
    {door && <DoorPanel d={door} locked={locked.has(door.id)} />}

    <Auto />
    <Chat />

    <Section title="尺寸檢查" hint={`${s.fail} 項不合格，${s.manual} 項待確認，${s.warn} 項代價，${s.pass} 項通過`} action={s.fail ? <button type="button" onClick={fix}>自動挪開</button> : undefined}>
      {shown.map(c => <div class={`check-row ${c.status}`} key={c.id}><b class={`tag ${c.status}`}>{MARK[c.status]}</b><div><button type="button" class="link" disabled={!c.targets.length} onClick={() => { a.select(c.targets[0]); box.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }}>{c.title}</button><small>{c.detail}</small>
        {(c.status === 'manual' || p.manual[c.id]) && <span class="btns tight">{p.manual[c.id] ? <button type="button" onClick={() => a.update(q => { delete q.manual[c.id]; })}>重新確認</button> : <><button type="button" onClick={() => a.update(q => { q.manual[c.id] = 'ok'; })}>沒問題</button><button type="button" onClick={() => a.update(q => { q.manual[c.id] = 'ng'; })}>有問題</button></>}</span>}
        {c.id.startsWith('robot-') && <Robot />}</div></div>)}
      <button type="button" class="ghost" onClick={() => setOnly(!only)}>{only ? `也列出通過的 ${s.pass} 項` : '只列需要注意的'}</button>
    </Section>

    <Versions checks={checks} />
    {adding && <Add close={() => setAdding(false)} />}
  </>;
}

function Robot() {
  const a = useApp(), r = a.p.robot;
  const set = (k: 'h' | 'd') => (v: string) => a.update(q => { const n = { h: q.robot?.h ?? 0, d: q.robot?.d ?? 0, [k]: Number(v) || 0 }; q.robot = n.h || n.d ? n : null; });
  return <div class="grid2"><Field label="集塵座高" type="number" unit="公分" value={r?.h || ''} onChange={set('h')} /><Field label="集塵座深" type="number" unit="公分" value={r?.d || ''} onChange={set('d')} /></div>;
}

function ItemPanel({ i, locked }: { i: Item; locked: boolean }) {
  const a = useApp(), [step, setStep] = useState(5);
  const mv = (dx: number, dy: number) => act([{ op: 'move', id: i.id, x: round(i.x + dx), y: round(i.y + dy) }], `mv-${i.id}`);
  const size = (k: 'w' | 'd' | 'top') => (v: string) => { const n = Number(v); if (!(n > 0)) return a.say('請填大於 0 的數字'); act([{ op: 'resize', id: i.id, w: k === 'w' ? n : i.w, d: k === 'd' ? n : i.d, ...(k === 'top' ? { top: n } : {}) }]); };
  const lock = () => a.update(q => { if (locked) q.constraints.forEach(c => { if (c.type === 'locked' && c.targets?.includes(i.id)) c.targets = c.targets.filter(t => t !== i.id); }); else q.constraints.push({ id: uid('c'), type: 'locked', subject: `${i.name}不能動`, quote: '在平面圖上鎖定', date: today(), active: true, targets: [i.id] }); });
  return <div class="panel"><header><b>{i.name}</b>{locked && <b class="tag">不可動</b>}<span class="grow" /><button type="button" class="ghost" onClick={() => a.select(null)}>完成</button></header>
    {!locked && <><div class="nudge"><button type="button" aria-label={`往西 ${step} 公分`} onClick={() => mv(-step, 0)}>←</button><button type="button" aria-label={`往北 ${step} 公分`} onClick={() => mv(0, -step)}>↑</button><button type="button" aria-label={`往南 ${step} 公分`} onClick={() => mv(0, step)}>↓</button><button type="button" aria-label={`往東 ${step} 公分`} onClick={() => mv(step, 0)}>→</button><button type="button" onClick={() => setStep(step === 1 ? 5 : step === 5 ? 10 : 1)}>每次 {step}</button><button type="button" onClick={() => act([{ op: 'rotate', id: i.id }])}>轉 90°</button></div>
      <div class="grid3"><Field label="東西向" type="number" value={round(i.w)} onChange={size('w')} /><Field label="南北向" type="number" value={round(i.d)} onChange={size('d')} /><Field label="頂部高" type="number" value={round(i.top)} onChange={size('top')} /></div>
      <Field label="名稱" value={i.name} onChange={v => act([{ op: 'rename', id: i.id, name: v }])} /></>}
    {i.note && <p class="hint">{i.note}</p>}
    <div class="btns"><button type="button" onClick={lock}>{locked ? '解除鎖定' : '設為不可動'}</button>{!locked && <><button type="button" onClick={() => { act([{ op: 'remove', id: i.id }]); a.update(q => { q.constraints.push({ id: uid('c'), type: 'later', subject: `${i.name} ${round(i.w)}×${round(i.d)}`, quote: '先不要，之後需要再加', date: today(), active: true }); }); }}>先不要</button><button type="button" onClick={() => act([{ op: 'remove', id: i.id }])}>移除</button></>}</div>
  </div>;
}

function DoorPanel({ d, locked }: { d: Door; locked: boolean }) {
  const a = useApp(), hz = isHorizontal(d), at = `dr-${d.id}`;
  const mv = (n: number) => act([{ op: 'door', id: d.id, x: hz ? d.x + n : d.x, y: hz ? d.y : d.y + n }], at);
  return <div class="panel"><header><b>{d.name}</b><small>寬 {round(doorWidth(d))}</small>{locked && <b class="tag">不可動</b>}<span class="grow" /><button type="button" class="ghost" onClick={() => a.select(null)}>完成</button></header>
    {!locked && <div class="btns"><button type="button" onClick={() => act([{ op: 'door', id: d.id, swing: opposite[d.swing] as Side }])}>換邊開</button><button type="button" onClick={() => act([{ op: 'door', id: d.id, hinge: flipHinge(d.hinge) }])}>換鉸鏈側</button>{!d.entrance && <button type="button" onClick={() => a.layout(l => { for (const x of l.doors) { if (x.id === d.id) { x.entrance = true; x.name = '大門'; } else if (x.entrance) { delete x.entrance; x.name = '門'; } } })}>設成大門</button>}<button type="button" onClick={() => mv(-5)}>{hz ? '往西 5' : '往北 5'}</button><button type="button" onClick={() => mv(5)}>{hz ? '往東 5' : '往南 5'}</button><Confirm ask="確定移除" onYes={() => a.layout(l => { l.doors = l.doors.filter(x => x.id !== d.id); })}>移除</Confirm></div>}
    {locked && <p class="hint">「案子」頁的限制裡可以停用這條鎖定。</p>}
  </div>;
}

function Add({ close }: { close: () => void }) {
  const a = useApp(), [k, setK] = useState(0), [w, setW] = useState('152'), [d, setD] = useState('188'), [room, setRoom] = useState(a.p.rooms[0]?.id ?? '');
  const go = () => {
    const [name, model, , , top] = PRESET[k], r = a.p.rooms.find(x => x.id === room)!, W = Number(w), D = Number(d); if (!(W > 0) || !(D > 0)) return a.say('尺寸要大於 0');
    const id = uid('i'), q = [...r.rects].sort((x, y) => y.w * y.d - x.w * x.d)[0];
    // 找一個不重疊的空位，找不到就放中間
    let at = { x: Math.round(q.x + (q.w - W) / 2), y: Math.round(q.y + (q.d - D) / 2) };
    const mk = (x: number, y: number): Item => ({ id, name, kind: ['wardrobe', 'cabinet', 'bookcase'].includes(model) ? 'cabinet' : ['toilet', 'basin', 'shower', 'counter', 'fridge'].includes(model) ? 'fixture' : 'furniture', model, x, y, w: W, d: D, z: 0, top, back: 'n', color: ['bed', 'sofa', 'chair'].includes(model) ? '#8e8c88' : '#bf9468' });
    const bad = (x: number, y: number) => runChecks(a.p, { ...a.p.draft, items: [...a.p.draft.items, mk(x, y)] }).filter(c => c.status === 'fail').length;
    let best = bad(at.x, at.y);
    for (let x = q.x; x + W <= q.x + q.w && best; x += 20) for (let y = q.y; y + D <= q.y + q.d; y += 20) { const n = bad(x, y); if (n < best) { best = n; at = { x: Math.round(x), y: Math.round(y) }; } }
    act([{ op: 'add', item: mk(at.x, at.y) }]); a.select(id); close();
  };
  return <Sheet title="新增家具或櫃體" onClose={close}>
    <div class="chips">{PRESET.map((x, i) => <button type="button" key={x[0]} aria-pressed={i === k} onClick={() => { setK(i); setW(String(x[2])); setD(String(x[3])); }}>{x[0]}</button>)}</div>
    <div class="grid2"><Field label="東西向寬" type="number" unit="公分" value={w} onChange={setW} /><Field label="南北向深" type="number" unit="公分" value={d} onChange={setD} /></div>
    <label class="field"><span>放在</span><select value={room} onChange={(e: Event) => setRoom((e.target as HTMLSelectElement).value)}>{a.p.rooms.map(r => <option value={r.id} key={r.id}>{r.name}</option>)}</select></label>
    <button type="button" class="primary" onClick={go}>放到圖上</button>
  </Sheet>;
}

const pause = () => new Promise(r => setTimeout(r, 30));

/** 依需求自動排出 2～3 個方案 */
function Auto() {
  const a = useApp(), p = a.p, [busy, setBusy] = useState(''), [keepAll, setKeepAll] = useState(false), [out, setOut] = useState<{ base: Layout; list: AutoPlan[] } | null>(null), [note, setNote] = useState('');
  const wait = !!p.review && !p.review.done, has = p.draft.items.some(i => i.kind !== 'fixture');
  const run = async () => {
    const at = p, list: AutoPlan[] = [];
    setOut(null); setNote('');
    try {
      let programs: Program[] | undefined;
      if (a.ai) {
        setBusy('讀需求中…');
        try { programs = readPrograms(await a.ai.json(programPrompt(p)), p); } catch { /* 改用內建的三個方向 */ }
        if (!programs?.length) { programs = undefined; setNote('這次沒讀到 AI 的建議，改用內建的三個方向排。'); }
      }
      setBusy('排家具中…'); await pause();
      for (const q of planSteps(at, programs, { keepAll })) { if (app.p.id !== at.id) return; if (q) { list.push(q); setOut({ base: at.draft, list: [...list] }); } setBusy(`排好 ${list.length} 個，繼續試…`); await pause(); }
      if (!list.length) setNote('排不出沒有「不合格」的方案。可以少放幾樣必要的東西，或先看看門的位置和開門方向。');
      else if (list.length === 1) setNote('只排得出這一個。空間限制比較大，其他方向都會有不合格的地方。');
    } catch (e) { a.say(e instanceof NoPlan ? e.message : err(e)); } finally { setBusy(''); }
  };
  const stale = out && out.base !== p.draft;
  return <Section title="自動排配置" hint="照案子裡寫的需求和限制，排出幾個尺寸檢查過得去的方案讓你挑。鎖定的東西和廚衛設備不會動。">
    {wait ? <p class="note warn">平面是自動描的，還沒核對。先到「案子」的「平面與牆」核對，再來排。</p> : <>
      {has && <label class="check"><input type="checkbox" checked={keepAll} onChange={() => setKeepAll(!keepAll)} />保留現在的家具，只補缺的</label>}
      <button type="button" class={has ? '' : 'primary'} disabled={!!busy} onClick={() => void run()}>{busy || (has ? '重新排幾個方案' : '排 3 個方案')}</button></>}
    {note && <p class="note">{note}</p>}
    {stale && !busy && <p class="note warn">這段期間圖又改過了，請重新排一次。</p>}
    {!stale && out?.list.map((q, k) => <PlanCard key={k} q={q} pick={() => { a.update(z => { z.draft = clone(q.layout); }); setOut(null); a.say(`換成「${q.title}」了，不滿意可以復原`); }} />)}
  </Section>;
}

function PlanCard({ q, pick }: { q: AutoPlan; pick: () => void }) {
  const p = useApp().p, svg = useMemo(() => drawPlan(p, q.layout, { style: 'clean', version: '', date: '', bare: true }).svg, [q]);
  const c = useMemo(() => runChecks(p, q.layout), [q]), costs = costsOf(c.filter(k => k.status === 'warn')), old = costsOf(c.filter(k => k.status === 'fail'));
  return <div class="option"><b>{q.title}</b><p>{q.why}</p><Svg html={svg} label={q.title} />
    {!!q.missing.length && <p class="note warn">放不下：{q.missing.join('、')}</p>}
    {!!old.length && <p class="note warn">格局本來就有、換家具解決不了：{old.join('、')}</p>}
    <p class="hint">{costs.length ? `代價 ${costs.length} 項` : '沒有代價項目'}</p>
    {!!costs.length && <ul>{costs.slice(0, 5).map(c => <li key={c}>{c}</li>)}</ul>}
    <div class="btns"><button type="button" class="primary" onClick={pick}>選這個</button></div></div>;
}

function Chat() {
  const a = useApp(), p = a.p;
  const [t, setT] = useState(''), [busy, setBusy] = useState(false), [hist, setHist] = useState<{ me: string; ai: string }[]>([]), [prop, setProp] = useState<{ v: Proposal; base: Layout } | null>(null), [keep, setKeep] = useState<Record<number, boolean>>({});
  if (!a.ai) return a.aiReady ? <p class="note">「用說的改圖」要在 Claude 裡打開這一頁才能用。手動修改、檢查和出圖都不受影響。</p> : null;
  const ask = async (e: Event) => {
    e.preventDefault(); const q = t.trim(); if (!q || busy) return;
    setBusy(true); setProp(null);
    try { const base = p.draft, v = readProposal(await a.ai!.json(chatPrompt(p, hist, q))); setHist(h => [...h, { me: q, ai: v.reply }]); setProp({ v, base }); setKeep({}); setT(''); } catch (x) { a.say(err(x)); }
    setBusy(false);
  };
  const stale = prop && prop.base !== p.draft;
  return <Section title="用說的改" hint="一次說一兩件事。會先給你看改了什麼，按套用才會動到圖。">
    {hist.slice(-1).map(h => <div class="talk" key={h.me}><p class="me">{h.me}</p><p>{h.ai}</p></div>)}
    {prop && <>
      {stale && <p class="note warn">這段期間圖又改過了，請重新說一次。</p>}
      {!stale && prop.v.options.map((o, k) => <Option key={k} o={o} many={prop.v.options.length > 1} base={prop.base} done={() => setProp({ v: { ...prop.v, options: [] }, base: p.draft })} />)}
      {prop.v.remember.map((r, k) => !keep[k] && <div class="line" key={k}><span>記成限制「{{ locked: '不可動', must: '一定要', ban: '不要', later: '之後再說' }[r.type]}」<small>{r.subject}</small></span><span class="btns tight"><button type="button" onClick={() => { a.update(q => { q.constraints.push(toConstraint(r)); }); setKeep({ ...keep, [k]: true }); }}>記下</button><button type="button" class="ghost" onClick={() => setKeep({ ...keep, [k]: true })}>不用</button></span></div>)}
      {prop.v.specs.map((s, k) => !keep[100 + k] && <div class="line" key={s}><span>記成定案規格<small>{s}</small></span><span class="btns tight"><button type="button" onClick={() => { a.update(q => { q.specs.push(s); }); setKeep({ ...keep, [100 + k]: true }); }}>記下</button><button type="button" class="ghost" onClick={() => setKeep({ ...keep, [100 + k]: true })}>不用</button></span></div>)}
    </>}
    <form class="add" onSubmit={ask}><textarea rows={2} aria-label="想怎麼改" placeholder="例如：沙發往南移 20，茶几跟著" value={t} onInput={(e: Event) => setT((e.target as HTMLTextAreaElement).value)} /><button type="submit" class="primary" disabled={busy || !t.trim()}>{busy ? '想一下…' : '送出'}</button></form>
  </Section>;
}

function Option({ o, many, base, done }: { o: Proposal['options'][number]; many: boolean; base: Layout; done: () => void }) {
  const a = useApp(), p = a.p;
  const r = useMemo(() => applyOps(base, clone(o.ops), p.constraints), [o, base]);
  const d = diff(base, r.layout), now = summary(runChecks(p, base)), next = summary(runChecks(p, r.layout));
  const svg = useMemo(() => drawPlan(p, r.layout, { style: 'clean', version: '', date: '', bare: true }).svg, [r]);
  return <div class="option"><b>{o.title}</b><Svg html={svg} label={o.title} />
    <ul>{d.map(x => <li key={x}>{x}</li>)}{!d.length && <li>配置不變</li>}{r.rejected.map(x => <li class="bad" key={x}>{x}</li>)}</ul>
    <p class="hint">不合格 {now.fail} → {next.fail}，代價 {now.warn} → {next.warn}</p>
    {!!d.length && <div class="btns"><button type="button" class="primary" onClick={() => { a.update(q => { q.draft = r.layout; }); done(); }}>{many ? '選這個' : '套用'}</button><button type="button" onClick={done}>都不要</button></div>}
  </div>;
}

function Versions({ checks }: { checks: Check[] }) {
  const a = useApp(), p = a.p, [note, setNote] = useState(''), [see, setSee] = useState<Version | null>(null);
  const base = p.versions.find(v => v.no === p.baseNo), changes = base ? diff(base.layout, p.draft) : [], lab = versionLabel(p), no = nextNo(p);
  const save = () => {
    a.update(q => { q.versions.push({ id: `v${no}-${uid('')}`, no, date: today(), note: note.trim() || changes[0] || '第一版', layout: clone(q.draft), changes: changes.length ? changes : ['第一版'], costs: costsOf(checks) }); q.baseNo = no; });
    setNote(''); a.say(`存成 v${no}`);
  };
  return <Section title="版本" hint={lab.dirty ? '目前的草稿還沒存成版本。' : `目前就是 ${lab.text}。`}>
    {lab.dirty && <div class="panel plain">{!!changes.length && <ul>{changes.map(c => <li key={c}>{c}</li>)}</ul>}
      <form class="add" onSubmit={(e: Event) => { e.preventDefault(); save(); }}><input aria-label="版本說明" placeholder="這版改了什麼（可不填）" value={note} onInput={(e: Event) => setNote((e.target as HTMLInputElement).value)} /><button type="submit" class="primary">存成 v{no}</button></form></div>}
    {[...p.versions].reverse().map(v => <div class="line" key={v.id}><button type="button" class="link grow" onClick={() => setSee(v)}>v{v.no}<small>{v.date}　{v.note}</small></button>{v.no === p.baseNo && <b class="tag">目前</b>}</div>)}
    {see && <VersionSheet v={see} close={() => setSee(null)} />}
  </Section>;
}

function VersionSheet({ v, close }: { v: Version; close: () => void }) {
  const a = useApp(), p = a.p, d = diff(v.layout, p.draft);
  const pic = (l: Layout) => drawPlan(p, l, { style: 'clean', version: '', date: '', bare: true }).svg;
  return <Sheet title={`v${v.no} ${v.note}`} onClose={close} wide>
    <div class="pair"><figure><figcaption>v{v.no}</figcaption><Svg html={pic(v.layout)} label={`v${v.no}`} /></figure><figure><figcaption>目前</figcaption><Svg html={pic(p.draft)} label="目前" /></figure></div>
    <h3>從 v{v.no} 到目前改了什麼</h3><ul>{d.map(x => <li key={x}>{x}</li>)}{!d.length && <li>沒有差別</li>}</ul>
    {!!v.changes.length && <><h3>這版當時的修改</h3><ul>{v.changes.map(x => <li key={x}>{x}</li>)}</ul></>}
    {!!v.costs.length && <><h3>這版的代價</h3><ul>{v.costs.map(x => <li key={x}>{x}</li>)}</ul></>}
    {!!d.length && <button type="button" onClick={() => { a.update(q => { q.draft = clone(v.layout); q.baseNo = v.no; }); a.say(`已還原成 v${v.no}，可以按復原退回`); close(); }}>還原成這一版</button>}
  </Sheet>;
}
