import { useState } from 'preact/hooks';
import type { BudgetRow } from '../core/types';
import { computeBudget, wan, type BudgetLine } from '../core/budget';
import { round, today, uid } from '../core/geometry';
import { useApp } from '../state';
import { pricePrompt } from '../ai';
import { Confirm, err, Field, Section } from './kit';

export function Budget() {
  const a = useApp(), p = a.p, b = computeBudget(p, p.draft), max = p.brief.budgetWan * 10000;
  const range = (r: { low: number; high: number }) => `${wan(r.low)}–${wan(r.high)}`;
  const add = (group: BudgetRow['group']) => a.update(q => { q.budget.push({ id: uid('b'), group, name: '新項目', unit: '式', auto: 'manual', qty: 1, low: 0, high: 0, included: false, source: '自己填的' }); });
  const block = (g: BudgetRow['group'], title: string, r: { low: number; high: number }) => <Section title={title} hint={range(r)} action={<button type="button" onClick={() => add(g)}>新增</button>}>{b.lines.filter(l => l.group === g).map(l => <Row l={l} key={l.id} />)}
    {g === 'work' && <div class="grid2"><Field label="監工費低" type="number" unit="%" value={p.supervisionLow} onChange={v => a.update(q => { q.supervisionLow = Math.max(0, Number(v) || 0); })} /><Field label="監工費高" type="number" unit="%" value={p.supervisionHigh} onChange={v => a.update(q => { q.supervisionHigh = Math.max(0, Number(v) || 0); })} /></div>}</Section>;
  return <>
    <section class="sum"><p>總計區間</p><strong>{range(b.total)}</strong><p>建議先抓 {wan(b.suggest.total)}{max ? (b.total.high > max ? `，高標超過總預算 ${wan(b.total.high - max)}` : `，在總預算 ${wan(max)} 之內`) : ''}</p></section>
    <p class="note">只算下面列出的項目。拆除清運、冷氣、燈具、木作天花、窗簾、保護工程這些還沒列，要估進去請自己新增。單價是參考價，發包前以報價單為準。</p>
    {block('work', '工程', b.work)}{block('furniture', '家具與家電', b.furniture)}
  </>;
}

function Row({ l }: { l: BudgetLine }) {
  const a = useApp(), [busy, setBusy] = useState(false), auto = l.auto && l.auto !== 'manual';
  const set = (f: (b: BudgetRow) => void) => a.update(q => { f(q.budget.find(x => x.id === l.id)!); });
  const num = (k: 'low' | 'high' | 'qty') => (v: string) => { const n = Number(v); if (!(n >= 0)) return a.say('請填數字'); set(x => { x[k] = n; if (k !== 'qty') { x.source = '自己填的'; delete x.sourceUrl; } }); };
  const look = async () => {
    setBusy(true);
    try {
      const r = await a.ai!.search<{ low?: number; high?: number; source?: string; url?: string; found?: boolean }>(pricePrompt(l.name, l.unit)), lo = Number(r?.low), hi = Number(r?.high);
      if (!r?.found || !(lo > 0) || !(hi >= lo)) a.say('查不到可靠的來源，先維持原價');
      else set(x => { x.low = lo; x.high = hi; x.source = `${String(r.source ?? '網路行情').slice(0, 60)}，${today()} 查`; if (/^https?:\/\//.test(String(r.url))) x.sourceUrl = String(r.url); else delete x.sourceUrl; });
    } catch (e) { a.say(err(e)); }
    setBusy(false);
  };
  return <details class={l.included ? 'row off' : 'row'}><summary><span>{l.name}<small>{round(l.amount)} {l.unit}{l.included ? '，建商已附' : ` × ${l.low.toLocaleString()}–${l.high.toLocaleString()}`}</small></span><b>{l.included ? '0' : `${wan(l.lowSum)}–${wan(l.highSum)}`}</b></summary>
    <Field label="項目" value={l.name} onChange={v => set(x => { x.name = v; })} />
    <div class="grid3"><Field label="單價低" type="number" value={l.low} onChange={num('low')} /><Field label="單價高" type="number" value={l.high} onChange={num('high')} />{auto ? <p class="field"><span>數量</span><b>{round(l.amount)} {l.unit}</b></p> : <Field label="數量" type="number" unit={l.unit} value={l.qty} onChange={num('qty')} />}</div>
    {auto && <p class="hint">數量由目前的平面自動算，改圖會跟著變。</p>}
    <p class="hint">來源：{l.sourceUrl ? <a href={l.sourceUrl} target="_blank" rel="noopener noreferrer">{l.source}</a> : l.source}</p>
    <label class="check"><input type="checkbox" checked={l.included} onChange={() => set(x => { x.included = !x.included; })} />建商已附，不計價</label>
    <div class="btns">{a.ai?.canSearch && !l.included && <button type="button" disabled={busy} onClick={look}>{busy ? '查詢中…' : '上網查行情'}</button>}<Confirm ask="確定刪除" onYes={() => a.update(q => { q.budget = q.budget.filter(x => x.id !== l.id); })}>刪除</Confirm></div>
  </details>;
}
