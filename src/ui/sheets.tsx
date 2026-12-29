import { useMemo, useState } from 'preact/hooks';
import { zipSync, strToU8 } from 'fflate';
import type { Project } from '../core/types';
import { costsOf, runChecks } from '../core/checks';
import { computeBudget, wan } from '../core/budget';
import { layoutHash, roomOf, today } from '../core/geometry';
import { handoffText, safe } from '../core/prompt';
import { capacity, drawElevation, drawSection, drawStorage, listElevations } from '../draw/elevation';
import { drawPlan, STYLE_NAME, type PlanStyle } from '../draw/plan';
import { useApp, versionLabel } from '../state';
import { saveFile } from '../platform';
import { svgToPng } from '../render';
import { Blob2, err, Section, Sheet } from './kit';

interface Job { id: string; group: string; name: string; file: string; deps: string[]; draw: () => { svg: string; w: number; h: number; overlaps: string[]; missed: string[] } }

/** 這個案子目前能出的所有圖。deps 是圖上用到的物件，任何一個變了就算過期。 */
export function jobs(p: Project): Job[] {
  const l = p.draft, lab = versionLabel(p), date = today(), all = [...l.items, ...l.doors].map(i => i.id), beds = p.rooms.filter(r => r.kind === 'bedroom').length;
  const pre = `${/[A-Z]\d+/.exec(p.brief.name)?.[0] ?? (safe(p.brief.name).slice(0, 12) || "home")}-${beds}room-${lab.file}`;
  const styles: [PlanStyle, string][] = [['water', ''], ['clean', 'c'], ['cad', '-CAD']];
  const out: Job[] = styles.map(([s, x]) => ({ id: `plan-${s}`, group: '全戶平面', name: `平面配置圖（${STYLE_NAME[s]}）`, file: `${pre}${x}.png`, deps: all, draw: () => drawPlan(p, l, { style: s, version: lab.text, date }) }));
  if (p.mep?.length) out.push({ id: 'mep', group: '機電', name: '建商機電點位疊圖', file: `mep-${lab.file}.png`, deps: all, draw: () => drawPlan(p, l, { style: 'cad', mep: true, version: lab.text, date }) });
  for (const r of p.rooms) if (r.kind !== 'acdeck' && r.kind !== 'hall') out.push({ id: `room-${r.id}`, group: '單房間平面', name: `${r.name}平面圖`, file: `room-${safe(r.name)}-${lab.file}.png`, deps: [...l.items.filter(i => roomOf(i, p.rooms)?.id === r.id), ...l.doors.filter(d => d.room === r.id)].map(i => i.id), draw: () => drawPlan(p, l, { style: 'clean', room: r.id, version: lab.text, date }) });
  for (const e of listElevations(p, l)) out.push({ id: `elev-${e.id}`, group: '立面', name: e.title, file: `elevation-${safe(e.title)}-${lab.file}.png`, deps: e.deps, draw: () => drawElevation(p, l, e, lab.text, date) });
  if (l.items.some(i => i.kind === 'cabinet')) out.push({ id: 'storage', group: '收納與剖面', name: '收納分配圖', file: `storage-map-${lab.file}.png`, deps: l.items.filter(i => i.kind === 'cabinet').map(i => i.id), draw: () => drawStorage(p, l, lab.text, date) });
  if (l.items.some(i => i.model === 'loft') || p.shell.height > 320) out.push({ id: 'section', group: '收納與剖面', name: '樓高剖面圖', file: `section-${lab.file}.png`, deps: all, draw: () => drawSection(p, l, lab.text, date) });
  return out;
}

/** 圖的指紋：用到的物件加上牆、窗、房間 */
const hashOf = (p: Project, deps: string[]) => layoutHash(p.draft, deps, [p.shell, p.rooms]);

export function Sheets() {
  const a = useApp(), p = a.p, list = useMemo(() => jobs(p), [p]), lab = versionLabel(p);
  const [see, setSee] = useState<{ j: Job; b: Blob; warn: string[] } | null>(null), [busy, setBusy] = useState(''), [big, setBig] = useState(false);
  const state = (j: Job) => { const d = p.deliverables.find(x => x.id === j.id); return !d ? '' : d.hash === hashOf(p, j.deps) ? 'new' : 'old'; };
  const record = (js: Job[]) => a.update(q => { for (const j of js) { q.deliverables = q.deliverables.filter(d => d.id !== j.id); q.deliverables.push({ id: j.id, kind: j.group, file: j.file, versionNo: q.baseNo, date: today(), hash: hashOf(q, j.deps), deps: j.deps }); } });
  const open = async (j: Job) => { setBusy(j.id); try { const d = j.draw(); setSee({ j, b: await svgToPng(d.svg, d.w, d.h), warn: [...d.missed.map(x => `放不下標籤：${x}`), ...d.overlaps.map(x => `標籤重疊：${x}`)] }); setBig(false); } catch (e) { a.say(err(e)); } setBusy(''); };
  const save = async (j: Job, b: Blob) => { try { if (await saveFile(j.file, b)) record([j]); } catch (e) { a.say(err(e)); } };
  const pack = async () => {
    try {
      const files: Record<string, Uint8Array> = {}, b = computeBudget(p, p.draft), take = list.filter(j => j.id !== 'plan-water');
      for (let i = 0; i < take.length; i++) { setBusy(`pack ${i + 1}/${take.length}`); const j = take[i], d = j.draw(); files[`${j.group}/${j.file}`] = new Uint8Array(await (await svgToPng(d.svg, d.w, d.h)).arrayBuffer()); }
      files['說明.md'] = strToU8(handoffText(p, p.draft, p.baseNo, costsOf(runChecks(p, p.draft)), [`工程 ${wan(b.work.low)}–${wan(b.work.high)}（含監工 ${p.supervisionLow}–${p.supervisionHigh}%）`, `家具家電 ${wan(b.furniture.low)}–${wan(b.furniture.high)}`, '單價是參考價，以廠商報價為準']));
      const z = zipSync(files, { level: 0 });
      if (await saveFile(`construction-pack-${lab.file}.zip`, new Blob([z as Uint8Array<ArrayBuffer>], { type: 'application/zip' }))) record(take);
    } catch (e) { a.say(err(e)); }
    setBusy('');
  };
  if (!p.rooms.length) return <Section title="還沒有圖"><p class="empty">描好平面後，這裡會自動產生所有圖面。</p></Section>;
  const groups = [...new Set(list.map(j => j.group))], old = list.filter(j => state(j) === 'old').length;
  return <>
    <Section title="施工溝通包" hint={`${lab.text}的 CAD 平面、各房間、立面、收納圖和文字說明，打包成一個 zip。`}>
      {lab.dirty && <p class="note warn">草稿還沒存成版本。給工班前先到「配置」存一版，檔名才對得上。</p>}
      {!!old && <p class="note warn">有 {old} 張之前出過的圖已經過期，要重新下載。</p>}
      <button type="button" class="primary" disabled={!!busy} onClick={pack}>{busy.startsWith('pack') ? `畫圖中 ${busy.slice(5)}` : '下載施工包'}</button>
      <p class="hint">{p.mep?.length ? '機電疊圖畫的是建商原本的點位，你要新增的插座、燈具和冷氣位置還沒設計。' : '水電、燈具、空調配置圖不在裡面。'}</p>
    </Section>
    {groups.map(g => <Section title={g} key={g}>{list.filter(j => j.group === g).map(j => <div class="line" key={j.id}><button type="button" class="link grow" disabled={!!busy} onClick={() => open(j)}>{j.name}<small>{busy === j.id ? '產生中…' : j.file}</small></button>{state(j) === 'old' && <b class="tag fail">過期</b>}{state(j) === 'new' && <b class="tag pass">已出圖</b>}</div>)}</Section>)}
    <Capacity />
    {see && <Sheet title={see.j.name} onClose={() => setSee(null)} wide>
      <div class="btns"><button type="button" class="primary" onClick={() => save(see.j, see.b)}>下載 PNG</button><button type="button" onClick={() => setBig(!big)}>{big ? '縮回全圖' : '放大看字'}</button></div>
      {see.warn.map(w => <p class="note warn" key={w}>{w}</p>)}
      <div class={big ? 'paper big' : 'paper'}><Blob2 blob={see.b} alt={see.j.name} /></div>
      <p class="hint">在手機上也可以長按圖片存到照片。</p>
    </Sheet>}
  </>;
}

function Capacity() {
  const p = useApp().p, c = capacity(p.draft); if (!c.length) return null;
  const m = (n: number) => (n ? n.toLocaleString() : '–');
  return <Section title="收納量" hint="吊桿單位公分，其他是可用容積（公升）。"><div class="tablewrap"><table><thead><tr><th>櫃體</th><th>吊桿</th><th>層板抽屜</th><th>門片櫃</th><th>開放</th></tr></thead><tbody>{c.map(x => <tr key={x.id}><th scope="row">{x.name}</th><td>{m(x.hanging)}</td><td>{m(x.shelf)}</td><td>{m(x.closed)}</td><td>{m(x.open)}</td></tr>)}</tbody></table></div></Section>;
}
