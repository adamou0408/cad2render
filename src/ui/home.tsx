import { useState } from 'preact/hooks';
import type { Brief, ConstraintType, Material, Project } from '../core/types';
import { blankProject } from '../core/demo';
import { PING, roomArea, today, uid } from '../core/geometry';
import { homeStats, livingList } from '../core/living';
import { app, useApp } from '../state';
import { briefPrompt, readBrief, type BriefRead } from '../ai';
import { saveFile } from '../platform';
import { shrink } from '../render';
import { safe } from '../core/prompt';
import { Confirm, err, Field, Pick, Section, Sheet, Tabs } from './kit';
import { Trace } from './trace';
import { SharePanel, StudioPanel } from './account';
import { SAAS } from '../server';

const CT: Record<ConstraintType, string> = { locked: '不可動', must: '一定要', ban: '不要', later: '之後再說' };

const rooms = (p: Project) => p.rooms.filter(r => r.kind !== 'acdeck').length;

export function Home({ go }: { go: (t: string) => void }) {
  const a = useApp(), p = a.p;
  const [read, setRead] = useState<BriefRead | null>(null), [busy, setBusy] = useState(false), [trace, setTrace] = useState(false), [sw, setSw] = useState(false);
  const brief = (k: keyof Brief) => (v: string) => a.update(q => { (q.brief as unknown as Record<string, unknown>)[k] = typeof q.brief[k] === 'number' ? Number(v) || 0 : v; });
  const indoor = p.rooms.filter(r => r.kind !== 'balcony' && r.kind !== 'acdeck').reduce((s, r) => s + roomArea(r), 0) / PING;
  const scan = async (f: File[]) => {
    setBusy(true);
    try { setRead(readBrief(await a.ai!.json(briefPrompt, await Promise.all(f.slice(0, 6).map(async x => (await shrink(x)).blob))))); } catch (e) { a.say(err(e)); }
    setBusy(false);
  };
  return <>
    <Section title={p.brief.name || '未命名案子'} hint={p.rooms.length ? `${rooms(p)} 個空間，圖上室內 ${indoor.toFixed(1)} 坪，樓高 ${p.shell.height}` : '還沒有平面。先描一張底圖。'} action={<button type="button" onClick={() => setSw(true)}>切換案子</button>}>
      <Steps p={p} go={go} trace={() => setTrace(true)} />
    </Section>

    <Section title="建案與需求" hint="可以拍合約、贈品清單或手寫筆記，讓 Claude 先抄一份給你核對。" action={a.ai?.canSee && <Pick label={busy ? '讀取中…' : '拍照讀取'} multiple onPick={scan} />}>
      <div class="grid2">
        <Field label="案名" value={p.brief.name} onChange={brief('name')} />
        <Field label="登記用途" value={p.brief.usage} onChange={brief('usage')} />
        <Field label="權狀坪數" type="number" unit="坪" value={p.brief.deedPing || ''} onChange={brief('deedPing')} />
        <Field label="室內坪數" type="number" unit="坪" value={p.brief.indoorPing || ''} onChange={brief('indoorPing')} />
        <Field label="樓高" type="number" unit="公分" value={p.shell.height} onChange={v => { const n = Number(v); if (n >= 200 && n <= 700) a.update(q => { q.draft.items.forEach(i => { if (i.toCeiling && i.top === q.shell.height) i.top = n; }); q.draft.sections.forEach(s => { if (s.z1 === q.shell.height) s.z1 = n; }); q.shell.height = n; }); else a.say('樓高要在 200 到 700 之間'); }} />
        <Field label="總預算" type="number" unit="萬" value={p.brief.budgetWan || ''} onChange={brief('budgetWan')} />
      </div>
      <Field label="家人與作息" area value={p.brief.family} onChange={brief('family')} />
      <Field label="需求" area value={p.brief.needs} onChange={brief('needs')} />
      <Field label="風格" value={p.brief.style} onChange={brief('style')} />
      {/事務所|辦公|商業|廠/.test(p.brief.usage) && <p class="note warn">登記用途不是住宅。當住家使用、變更格局要不要申請，請先問建管單位或管委會，這裡不會替你下合法與否的結論。</p>}
    </Section>

    {SAAS && <SharePanel />}
    <Rules />

    <Section title="建商附贈" hint="已附的項目會從預算扣掉。" action={<button type="button" onClick={() => a.update(q => { q.gifts.push({ id: uid('g'), name: '新項目', detail: '', due: '', confirmed: 'unknown' }); })}>新增</button>}>
      {!p.gifts.length && <p class="empty">還沒有登錄附贈項目。</p>}
      {p.gifts.map(g => <details class="row" key={g.id}><summary><span>{g.name}<small>{[g.detail, g.due].filter(Boolean).join('，')}</small></span>{g.confirmed !== 'yes' && <b class="tag warn">待確認</b>}</summary>
        <Field label="名稱" value={g.name} onChange={v => a.update(q => { q.gifts.find(x => x.id === g.id)!.name = v; })} />
        <Field label="內容" value={g.detail} onChange={v => a.update(q => { q.gifts.find(x => x.id === g.id)!.detail = v; })} />
        <Field label="期限" value={g.due} onChange={v => a.update(q => { q.gifts.find(x => x.id === g.id)!.due = v; })} />
        <Tabs label="確認狀態" value={g.confirmed} options={[['yes', '已確認'], ['unknown', '待確認'], ['no', '沒有附']]} onChange={v => a.update(q => { q.gifts.find(x => x.id === g.id)!.confirmed = v; })} />
        <Confirm ask="再按一次刪除" onYes={() => a.update(q => { q.gifts = q.gifts.filter(x => x.id !== g.id); })}>刪除</Confirm>
      </details>)}
    </Section>

    <Section title="已定案規格" hint="會自動帶進之後的圖說與提示詞。">
      <List items={p.specs} onAdd={v => a.update(q => { q.specs.push(v); })} onDel={i => a.update(q => { q.specs.splice(i, 1); })} placeholder="例如：床頭上方不做櫃" />
    </Section>

    <Living />

    <Materials />

    <Decisions />

    {read && <ReadSheet r={read} close={() => setRead(null)} />}
    {SAAS && <StudioPanel />}
    {trace && <Trace close={() => setTrace(false)} />}
    {sw && <Switcher close={() => setSw(false)} />}
  </>;
}

function Steps({ p, go, trace }: { p: Project; go: (t: string) => void; trace: () => void }) {
  const rows: [string, string, () => void][] = [
    ['平面與牆', p.rooms.length ? `${rooms(p)} 個空間${p.shell.estimated ? '，尺寸 ±10%' : ''}` : '還沒描圖', trace],
    ['配置', p.versions.length ? `最新 v${Math.max(...p.versions.map(v => v.no))}，共 ${p.versions.length} 版` : '還沒存版本', () => go('plan')],
    ['3D 與效果圖', `${p.shots?.length ?? 0} 張效果圖`, () => go('three')],
    ['出圖與施工包', `已出 ${p.deliverables.length} 張`, () => go('sheets')],
    ['預算', `${p.budget.length} 個項目`, () => go('budget')],
  ];
  return <ul class="steps">{rows.map(([t, s, f]) => <li key={t}><button type="button" onClick={f}><span>{t}</span><small>{s}</small></button></li>)}</ul>;
}

function Rules() {
  const a = useApp(), p = a.p, [tab, setTab] = useState<ConstraintType>('locked'), [t, setT] = useState(''), [pick, setPick] = useState('');
  const list = p.constraints.filter(c => c.type === tab);
  const all = [...p.draft.doors, ...p.draft.items];
  return <Section title="限制" hint="「不可動」的東西，手動或用說的都改不了。">
    <Tabs label="限制種類" value={tab} options={(Object.keys(CT) as ConstraintType[]).map(k => [k, `${CT[k]} ${p.constraints.filter(c => c.type === k && c.active).length}`])} onChange={setTab} />
    {!list.length && <p class="empty">這一類還沒有。</p>}
    {list.map(c => <details class={c.active ? 'row' : 'row off'} key={c.id}><summary><span>{c.subject}{c.quote && c.quote !== c.subject && <small>「{c.quote}」</small>}</span>{!c.active && <b class="tag">停用</b>}</summary>
      <Field label="內容" value={c.subject} onChange={v => a.update(q => { q.constraints.find(x => x.id === c.id)!.subject = v; })} />
      {!!c.targets?.length && <p class="hint">鎖住：{c.targets.map(id => all.find(i => i.id === id)?.name).filter(Boolean).join('、')}</p>}
      <div class="btns"><button type="button" onClick={() => a.update(q => { const x = q.constraints.find(y => y.id === c.id)!; x.active = !x.active; })}>{c.active ? '停用' : '重新啟用'}</button>
        <Confirm ask="再按一次刪除" onYes={() => a.update(q => { q.constraints = q.constraints.filter(x => x.id !== c.id); })}>刪除</Confirm></div>
    </details>)}
    <form class="add" onSubmit={(e: Event) => { e.preventDefault(); if (!t.trim()) return; a.update(q => { q.constraints.push({ id: uid('c'), type: tab, subject: t.trim(), quote: t.trim(), date: today(), active: true, targets: pick ? [pick] : [] }); }); setT(''); setPick(''); }}>
      <input aria-label={`新增${CT[tab]}`} value={t} onInput={(e: Event) => setT((e.target as HTMLInputElement).value)} placeholder={`新增一條「${CT[tab]}」`} />
      {tab === 'locked' && <select aria-label="鎖住哪個物件" value={pick} onChange={(e: Event) => setPick((e.target as HTMLSelectElement).value)}><option value="">不指定物件</option>{all.map(i => <option value={i.id} key={i.id}>{i.name}</option>)}</select>}
      <button type="submit">加入</button>
    </form>
  </Section>;
}

function Decisions() {
  const a = useApp(), p = a.p, [t, setT] = useState(''), [c, setC] = useState(''), [r, setR] = useState('');
  return <Section title="決策紀錄" hint="選了什麼、否決了什麼。">
    {p.decisions.map(d => <details class="row" key={d.id}><summary><span>{d.topic}：{d.chosen}{d.rejected && <small>沒選 {d.rejected}</small>}</span></summary>
      <Field label="決定" value={d.chosen} onChange={v => a.update(q => { q.decisions.find(x => x.id === d.id)!.chosen = v; })} />
      <Field label="沒選的與原因" value={d.rejected} onChange={v => a.update(q => { q.decisions.find(x => x.id === d.id)!.rejected = v; })} />
      <Confirm ask="再按一次刪除" onYes={() => a.update(q => { q.decisions = q.decisions.filter(x => x.id !== d.id); })}>刪除</Confirm></details>)}
    <details class="row"><summary><span class="link">新增決策</span></summary>
      <Field label="議題" value={t} onChange={setT} /><Field label="決定" value={c} onChange={setC} /><Field label="沒選的與原因" value={r} onChange={setR} />
      <button type="button" onClick={() => { if (!t || !c) return a.say('議題和決定都要填'); a.update(q => { q.decisions.push({ id: uid('d'), date: today(), topic: t, chosen: c, rejected: r }); }); setT(''); setC(''); setR(''); }}>存起來</button>
    </details>
  </Section>;
}

function Living() {
  const a = useApp(), p = a.p, [all, setAll] = useState(false), l = livingList(p, p.draft), none = l.filter(x => !x.at);
  if (!p.draft.items.length) return null;
  return <Section title="生活用品放哪裡" hint={none.length ? `${none.length} 樣還沒有位置。依櫃體分格上寫的用途判斷。` : '每一樣都有位置了。'}>
    {(all ? l : none).map(x => <details class="row" key={x.id}><summary><span>{x.name}<small>{x.at || x.hint}</small></span>{!x.at && <b class="tag warn">沒位置</b>}</summary>
      <Field label="放在" value={p.places?.[x.id] ?? ''} placeholder={x.at || '例如：主臥掀床下'} onChange={v => a.update(q => { q.places = { ...q.places, [x.id]: v.trim() }; })} /></details>)}
    <button type="button" class="ghost" onClick={() => setAll(!all)}>{all ? '只看沒位置的' : `看全部 ${l.length} 樣`}</button>
  </Section>;
}

function Materials() {
  const a = useApp(), l = a.p.materials ?? [];
  const F: [keyof Omit<Material, 'id'>, string][] = [['place', '位置'], ['name', '項目'], ['spec', '規格、型號、顏色'], ['source', '依據']];
  return <Section title="材料表" hint="會放進施工包的說明。" action={<button type="button" onClick={() => a.update(q => { (q.materials ??= []).push({ id: uid('m'), place: '', name: '新項目', spec: '', source: '自己填的' }); })}>新增</button>}>
    {!l.length && <p class="empty">還沒有登錄材料。</p>}
    {l.map(m => <details class="row" key={m.id}><summary><span>{[m.place, m.name].filter(Boolean).join(' ')}<small>{m.spec}</small></span></summary>
      {F.map(([k, t]) => <Field key={k} label={t} value={m[k]} onChange={v => a.update(q => { q.materials!.find(x => x.id === m.id)![k] = v; })} />)}
      <Confirm ask="再按一次刪除" onYes={() => a.update(q => { q.materials = q.materials!.filter(x => x.id !== m.id); })}>刪除</Confirm></details>)}
  </Section>;
}

function Compare({ close }: { close: () => void }) {
  const a = useApp(), others = a.projects.filter(q => q.id !== a.p.id), [id, setId] = useState(others[0]?.id ?? ''), q = others.find(x => x.id === id);
  const A = homeStats(a.p), B = q ? homeStats(q) : [];
  return <Sheet title="比較兩個家" onClose={close} wide>
    <label class="field"><span>和哪一個比</span><select value={id} onChange={(e: Event) => setId((e.target as HTMLSelectElement).value)}>{others.map(o => <option key={o.id} value={o.id}>{o.brief.name}</option>)}</select></label>
    {q && <div class="tablewrap"><table class="cmp"><thead><tr><th></th><th>{a.p.brief.name}</th><th>{q.brief.name}</th></tr></thead><tbody>{A.map(([k, v], i) => <tr key={k}><th scope="row">{k}</th><td>{v}</td><td>{B[i][1]}</td></tr>)}</tbody></table></div>}
    <p class="hint">只比量得到的部分。採光、噪音、管理費和地點要自己加進來想。</p>
  </Sheet>;
}

function List({ items, onAdd, onDel, placeholder }: { items: string[]; onAdd: (v: string) => void; onDel: (i: number) => void; placeholder: string }) {
  const [t, setT] = useState('');
  return <>
    {items.map((s, i) => <div class="line" key={s + i}><span>{s}</span><Confirm ask="確定刪除" onYes={() => onDel(i)}>刪除</Confirm></div>)}
    <form class="add" onSubmit={(e: Event) => { e.preventDefault(); if (t.trim()) onAdd(t.trim()); setT(''); }}><input aria-label="新增規格" value={t} placeholder={placeholder} onInput={(e: Event) => setT((e.target as HTMLInputElement).value)} /><button type="submit">加入</button></form>
  </>;
}

const BL: Record<string, string> = { name: '案名', address: '地址', deedPing: '權狀坪數', indoorPing: '室內坪數', usage: '登記用途', orientation: '座向', needs: '需求' };
function ReadSheet({ r, close }: { r: BriefRead; close: () => void }) {
  const rows = Object.entries(r.brief);
  return <Sheet title="核對讀到的內容" onClose={close}>
    {!rows.length && !r.gifts.length && !r.height && <p class="empty">這幾張圖讀不出可用的內容，換一張正拍、字看得清楚的試試。</p>}
    {rows.map(([k, v]) => <div class="line" key={k}><span>{BL[k] ?? k}</span><b>{String(v)}</b></div>)}
    {!!r.height && <div class="line"><span>樓高</span><b>{r.height}</b></div>}
    {r.gifts.map(g => <div class="line" key={g.id}><span>附贈：{g.name}<small>{g.detail}</small></span></div>)}
    {!!r.unsure.length && <p class="note warn">看不清楚：{r.unsure.join('；')}</p>}
    <div class="btns"><button type="button" class="primary" onClick={() => { app.update(p => { Object.assign(p.brief, r.brief); if (r.height) p.shell.height = r.height; p.gifts.push(...r.gifts.filter(g => !p.gifts.some(x => x.name === g.name))); }); close(); }}>沒問題，套用</button><button type="button" onClick={close}>不要套用</button></div>
  </Sheet>;
}

function Switcher({ close }: { close: () => void }) {
  const a = useApp(), [name, setName] = useState(''), [cmp, setCmp] = useState(false);
  if (cmp) return <Compare close={() => setCmp(false)} />;
  const importJson = async (f: File) => {
    try {
      const q = JSON.parse(await f.text()) as Project;
      if (!q.id || !q.shell?.walls || !q.draft?.items || !Array.isArray(q.versions) || !q.brief || !Array.isArray(q.rooms)) throw new Error('這不是從這個 app 匯出的檔案');
      if (a.projects.some(x => x.id === q.id)) { q.id = 'p' + Date.now().toString(36); q.brief.name += '（匯入）'; }
      await a.add({ ...blankProject(''), ...q }); close();
    } catch (e) { a.say(e instanceof SyntaxError ? '檔案內容讀不懂' : err(e)); }
  };
  return <Sheet title="案子" onClose={close}>
    {a.projects.map(q => <div class="line" key={q.id}><button type="button" class="link grow" aria-current={q.id === a.p.id} onClick={() => { void a.open(q.id); close(); }}>{q.brief.name || '未命名'}<small>{q.id === a.p.id ? '目前開著' : `${q.versions.length} 版`}</small></button>{a.projects.length > 1 && <Confirm ask="永久刪除？" onYes={() => { a.remove(q.id).catch(e => a.say(err(e))); }}>刪除</Confirm>}</div>)}
    <form class="add" onSubmit={(e: Event) => { e.preventDefault(); void a.add(blankProject(name.trim() || '新案子')); close(); }}><input aria-label="新案子名稱" placeholder="新案子名稱" value={name} onInput={(e: Event) => setName((e.target as HTMLInputElement).value)} /><button type="submit">建立</button></form>
    <div class="btns">{a.projects.length > 1 && <button type="button" onClick={() => setCmp(true)}>比較兩個家</button>}<button type="button" onClick={() => { saveFile(`${safe(a.p.brief.name) || 'project'}.json`, new Blob([JSON.stringify(a.p, null, 1)], { type: 'application/json' })).catch(e => a.say(err(e))); }}>匯出這個案子</button>
      <label class="btn">匯入<input type="file" accept="application/json,.json" onChange={(e: Event) => { const t = e.target as HTMLInputElement; if (t.files?.[0]) void importJson(t.files[0]); t.value = ''; }} /></label></div>
  </Sheet>;
}
