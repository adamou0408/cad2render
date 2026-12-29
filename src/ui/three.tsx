import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { AiShot, Item } from '../core/types';
import { round, sizeLabel, uid } from '../core/geometry';
import { describeRoom, makeViews, type View } from '../core/views';
import { fixPrompt, LIGHTS, scenePrompt, shotFile, type Light } from '../core/prompt';
import { leakyRooms, openingsOf } from '../core/indoor';
import { drawPlan } from '../draw/plan';
import { HomeScene } from '../three/scene';
import { app, useApp, versionLabel } from '../state';
import { copy, images, saveFile } from '../platform';
import { shrink, sideBySide, svgToPng, tourVideo, videoType } from '../render';
import { auditPrompt } from '../ai';
import { Blob2, Confirm, err, Pick, Section, Sheet } from './kit';

export function Three() {
  const a = useApp(), p = a.p, host = useRef<HTMLDivElement>(null), sc = useRef<HomeScene | null>(null);
  const views = useMemo(() => makeViews(p), [p]);
  const [vid, setVid] = useState('bird'), [cut, setCut] = useState(true), [hit, setHit] = useState<Item | null>(null), [bad, setBad] = useState('');
  const v = views.find(x => x.id === vid) ?? views[0];
  useEffect(() => {
    try {
      const s = new HomeScene(host.current!); sc.current = s; s.onPick = setHit; s.build(app.p, app.p.draft); s.go(v, true);
      (window as unknown as Record<string, unknown>).__setCam = (pos: [number, number, number], target: [number, number, number], c = true, fov = 45) => s.go({ id: '', name: '', pos, target, cut: c, fov }, true);
      const ro = new ResizeObserver(() => s.resize()); ro.observe(host.current!);
      return () => { ro.disconnect(); s.dispose(); sc.current = null; };
    } catch { setBad('這台裝置開不了 3D。平面圖、立面圖和預算都還能用。'); return undefined; }
  }, []);
  useEffect(() => { sc.current?.build(p, p.draft); setHit(null); }, [p.draft, p.shell, p.rooms]);
  const go = (x: View) => { setVid(x.id); setCut(x.cut); sc.current?.go(x); setHit(null); };
  if (bad) return <p class="note warn">{bad}</p>;
  return <>
    <div class="view3d" ref={host} aria-label="3D 模型，可拖曳旋轉、兩指縮放" />
    <div class="chips scroll">{views.map(x => <button type="button" key={x.id} aria-pressed={x.id === v.id} onClick={() => go(x)}>{x.name}</button>)}</div>
    <div class="btns"><button type="button" aria-pressed={cut} onClick={() => { sc.current?.setCut(!cut); setCut(!cut); }}>{cut ? '看完整牆高' : '切到腰高'}</button>
      {hit ? <p class="hint grow"><b>{hit.name}</b> {sizeLabel(hit)}，高 {round(hit.z) ? `${round(hit.z)}–` : ''}{round(hit.top)}</p> : <p class="hint grow">點家具看尺寸。</p>}</div>
    <Airing scene={sc} />
    <Prompt v={v} scene={sc} />
    <Shots v={v} scene={sc} views={views} />
    <Tour />
  </>;
}

type SceneRef = { current: HomeScene | null };
const spaceOf = (v: View) => v.name.replace('（人眼）', '');

/** 門窗開關與匯出給 SnapAero 的室內模型 */
function Airing({ scene }: { scene: SceneRef }) {
  const a = useApp(), p = a.p, [busy, setBusy] = useState(false);
  const list = useMemo(() => openingsOf(p), [p]), leaks = useMemo(() => leakyRooms(p), [p]);
  if (!p.rooms.length || !list.length) return null;
  const set = (id: string, v: boolean) => a.update(q => { q.airing = { ...q.airing, [id]: v }; }, `air-${id}`);
  const run = async () => {
    setBusy(true);
    try { if (await saveFile(`indoor-${versionLabel(p).file}.glb`, await scene.current!.indoorGlb(p))) a.say('已匯出，到 SnapAero 打開這個檔案'); } catch (e) { a.say(err(e)); }
    setBusy(false);
  };
  const cols = p.shell.columns.length;
  return <Section title="室內通風模擬" hint={`先選打開哪些門窗，再匯出到 SnapAero。檔案包含天花板、家具和${cols ? ` ${cols} 根柱子` : '牆'}。`}>
    {!cols && <p class="note">這個案子還沒有柱子。到「案子」的「平面與牆」選「柱」，點兩個對角就能加上。</p>}
    {!!leaks.length && <p class="note warn">{leaks.join('、')}的牆沒有完全接起來，門窗全關也會漏風。到「平面與牆」補上缺口再匯出。</p>}
    <div class="chips" role="group" aria-label="打開的門窗">{list.map(o => <button type="button" key={o.id} aria-pressed={o.open} onClick={() => set(o.id, !o.open)}>{o.name}：{o.open ? '開' : '關'}</button>)}</div>
    <p class="hint">窗戶以橫拉窗計算，打開時通風面積是一半。</p>
    <button type="button" class="primary" disabled={busy} onClick={run}>{busy ? '匯出中…' : '匯出室內模型（GLB）'}</button>
  </Section>;
}

function Prompt({ v, scene }: { v: View; scene: SceneRef }) {
  const a = useApp(), p = a.p, [light, setLight] = useState<Light>('day'), [text, setText] = useState(''), [ref, setRef] = useState<Blob | null>(null), [plan, setPlan] = useState<Blob | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { setRef(null); }, [v.id, p.draft]);
  useEffect(() => { setText(scenePrompt(p, p.draft, v, light, spaceOf(v))); }, [p, v, light]);
  const lab = versionLabel(p);
  const make = async () => {
    setBusy(true);
    try { setRef(await scene.current!.shot(v)); const d = drawPlan(p, p.draft, { style: 'clean', version: lab.text, date: new Date().toISOString().slice(0, 10) }); setPlan(await svgToPng(d.svg, d.w, d.h, 2)); } catch (e) { a.say(err(e)); }
    setBusy(false);
  };
  const save = (n: string, b: Blob) => saveFile(n, b).catch(e => a.say(err(e)));
  return <Section title="AI 效果圖的材料" hint="到 Gemini 開一個新對話，一間一個。先附平面圖，再附 3D 截圖，最後貼上文字。">
    <label class="field"><span>光線</span><select value={light} onChange={(e: Event) => setLight((e.target as HTMLSelectElement).value as Light)}>{Object.entries(LIGHTS).map(([k, t]) => <option value={k} key={k}>{t}</option>)}</select></label>
    {!ref && <button type="button" disabled={busy} onClick={make}>{busy ? '產生中…' : `產生「${v.name}」的兩張附圖`}</button>}
    {ref && plan && <div class="pair"><figure><figcaption>第一張：平面圖</figcaption><Blob2 blob={plan} alt="乾淨風平面圖" /><button type="button" onClick={() => save(`plan-${lab.file}c.png`, plan)}>下載</button></figure><figure><figcaption>第二張：3D 截圖</figcaption><Blob2 blob={ref} alt="3D 截圖" /><button type="button" onClick={() => save(`ref-${shotFile(1, spaceOf(v)).slice(3)}`, ref)}>下載</button></figure></div>}
    <label class="field"><span>提示詞（可以先改再複製）</span><textarea rows={9} value={text} onInput={(e: Event) => setText((e.target as HTMLTextAreaElement).value)} /></label>
    <button type="button" class="primary" onClick={async () => a.say((await copy(text)) ? '已複製提示詞' : '這裡不能自動複製，請長按文字框全選')}>複製提示詞</button>
  </Section>;
}

const keyOf = (s: AiShot) => `${app.p.id}:shot:${s.id}`;
function useImages(shots: AiShot[]) {
  const [m, set] = useState<Record<string, Blob | null>>({});
  useEffect(() => { let on = true; void Promise.all(shots.map(async s => [s.id, await images.get(keyOf(s))] as const)).then(r => { if (on) set(Object.fromEntries(r)); }); return () => { on = false; }; }, [shots.map(s => s.id).join()]);
  return m;
}

function Shots({ v, scene, views }: { v: View; scene: SceneRef; views: View[] }) {
  const a = useApp(), p = a.p, shots = p.shots ?? [], im = useImages(shots), [open, setOpen] = useState<string | null>(null);
  const add = async (f: File[]) => {
    try {
      for (const x of f) {
        const { blob } = await shrink(x, 2048), id = uid('s'); const kept = await images.put(`${p.id}:shot:${id}`, blob);
        a.update(q => { const l = (q.shots ??= []); const same = l.filter(s => s.view === v.id); const no = same[0]?.no ?? Math.max(0, ...l.map(s => s.no)) + 1; l.push({ id, no, view: v.id, space: spaceOf(v), label: 'ABCDEFGH'[same.length] ?? '', versionNo: q.baseNo, issues: [] }); });
        if (!kept) a.say('這個瀏覽器存不了圖片，關掉頁面後要重新加入');
      }
    } catch (e) { a.say(err(e)); }
  };
  const cur = shots.find(s => s.id === open);
  return <Section title="檢查效果圖" hint={`把生好的圖加進來，和「${v.name}」的模型並排比對。圖片只存在這台裝置。`} action={<Pick label="加入圖片" multiple onPick={add} />}>
    {!shots.length && <p class="empty">還沒有效果圖。</p>}
    <div class="thumbs">{shots.map(s => <button type="button" key={s.id} onClick={() => setOpen(s.id)}>{im[s.id] ? <Blob2 blob={im[s.id]!} alt={s.space} /> : <span class="blank">圖在別台裝置</span>}<span>{String(s.no).padStart(2, '0')}{s.label} {s.space}</span>{s.versionNo !== p.baseNo && <b class="tag warn">v{s.versionNo}，過期</b>}{s.verdict && <b class={`tag ${s.verdict === 'ok' ? 'pass' : 'fail'}`}>{s.verdict === 'ok' ? '符合' : '要修'}</b>}</button>)}</div>
    {cur && <ShotSheet s={cur} img={im[cur.id] ?? null} view={views.find(x => x.id === cur.view)} scene={scene} close={() => setOpen(null)} peers={shots.filter(x => x.view === cur.view && x.id !== cur.id && im[x.id]).map(x => ({ s: x, b: im[x.id]! }))} />}
  </Section>;
}

function ShotSheet({ s, img, view, scene, close, peers }: { s: AiShot; img: Blob | null; view?: View; scene: SceneRef; close: () => void; peers: { s: AiShot; b: Blob }[] }) {
  const a = useApp(), p = a.p, [ref, setRef] = useState<Blob | null>(null), [busy, setBusy] = useState(false), [t, setT] = useState('');
  useEffect(() => { if (view) scene.current?.shot(view).then(setRef).catch(() => {}); }, []);
  const set = (f: (x: AiShot) => void) => a.update(q => { f(q.shots!.find(x => x.id === s.id)!); });
  const audit = async () => {
    if (!img || !ref || !view) return; setBusy(true);
    try {
      const d = describeRoom(p, p.draft, view), r = (await a.ai!.json<{ issues?: unknown; note?: unknown }>(auditPrompt(s.space, [`左：${d.left.join('；')}`, `中：${d.mid.join('；')}`, `右：${d.right.join('；')}`].join('\n')), [(await shrink(ref, 1200)).blob, (await shrink(img, 1200)).blob]));
      const issues = (Array.isArray(r.issues) ? r.issues : []).map(x => String(x).slice(0, 160)).slice(0, 10);
      set(x => { x.issues = issues; x.verdict = issues.length ? 'fix' : 'ok'; x.fix = String(r.note ?? '').slice(0, 200); });
    } catch (e) { a.say(err(e)); }
    setBusy(false);
  };
  const compare = async (other?: { s: AiShot; b: Blob }) => {
    try {
      const parts = other ? [{ title: `${s.label} 方案`, blob: img! }, { title: `${other.s.label} 方案`, blob: other.b }] : [{ title: '模型（正確配置）', blob: ref! }, { title: `效果圖 ${s.label}`, blob: img! }];
      await saveFile(shotFile(s.no, s.space, '比較'), await sideBySide(parts, s.fix ?? ''));
    } catch (e) { a.say(err(e)); }
  };
  return <Sheet title={`${s.space} ${s.label}`} onClose={close} wide>
    <div class="pair"><figure><figcaption>模型</figcaption>{ref ? <Blob2 blob={ref} alt="模型截圖" /> : <span class="blank">產生中…</span>}</figure><figure><figcaption>效果圖</figcaption>{img ? <Blob2 blob={img} alt="AI 效果圖" /> : <span class="blank">圖在別台裝置</span>}</figure></div>
    <p class="hint">效果圖只看感覺，尺寸一律以平面圖為準。</p>
    <div class="btns">{a.ai?.canSee && <button type="button" class="primary" disabled={busy || !img || !ref} onClick={audit}>{busy ? '比對中…' : '請 Claude 找出畫錯的地方'}</button>}<button type="button" onClick={() => set(x => { x.verdict = 'ok'; x.issues = []; })}>我看過，符合</button></div>
    {s.fix && <p>{s.fix}</p>}
    {s.issues.map((x, i) => <div class="line" key={x + i}><span>{x}</span><button type="button" class="ghost" onClick={() => set(q => { q.issues.splice(i, 1); if (!q.issues.length) q.verdict = undefined; })}>不算錯</button></div>)}
    <form class="add" onSubmit={(e: Event) => { e.preventDefault(); if (t.trim()) set(q => { q.issues.push(t.trim()); q.verdict = 'fix'; }); setT(''); }}><input aria-label="自己加一點" placeholder="自己加一點，例如：床型不對" value={t} onInput={(e: Event) => setT((e.target as HTMLInputElement).value)} /><button type="submit">加入</button></form>
    {!!s.issues.length && <><label class="field"><span>修正提示詞</span><textarea rows={6} readOnly value={fixPrompt(s.issues, s.space)} /></label><button type="button" onClick={async () => a.say((await copy(fixPrompt(s.issues, s.space))) ? '已複製修正提示詞' : '請長按文字框全選')}>複製修正提示詞</button></>}
    <div class="btns"><button type="button" disabled={!img || !ref} onClick={() => compare()}>下載並排比較圖</button>{img && peers.map(o => <button type="button" key={o.s.id} onClick={() => compare(o)}>和 {o.s.label} 並排</button>)}{img && <button type="button" onClick={() => saveFile(shotFile(s.no, s.space, s.label), img).catch(e => a.say(err(e)))}>用正式檔名下載</button>}
      <Confirm ask="確定刪除" onYes={() => { void images.del(keyOf(s)); a.update(q => { q.shots = q.shots!.filter(x => x.id !== s.id); }); close(); }}>刪除</Confirm></div>
  </Sheet>;
}

function Tour() {
  const a = useApp(), p = a.p, shots = p.shots ?? [], im = useImages(shots), [off, setOff] = useState<Record<string, boolean>>({}), [k, setK] = useState(-1), [out, setOut] = useState<Blob | null>(null), stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  const use = shots.filter(s => im[s.id] && !off[s.id]);
  if (!shots.length) return null;
  if (!videoType()) return <p class="note">這個瀏覽器不能錄影片，換 Safari 或 Chrome 再試。</p>;
  const run = async () => {
    stop.current = new AbortController(); setOut(null); setK(0);
    try { setOut(await tourVideo(use.map(s => ({ blob: im[s.id]!, title: s.space, sub: [p.brief.style, `v${s.versionNo}`].filter(Boolean).join('　') })), p.brief.name, setK, stop.current.signal)); } catch (e) { a.say(err(e)); }
    setK(-1);
  };
  const ext = out?.type.includes('mp4') ? 'mp4' : 'webm';
  return <Section title="導覽影片" hint="直式 1080×1920、無聲，每張圖 4.5 秒。錄的時候請停在這一頁。">
    {shots.filter(s => im[s.id]).map(s => <label class="check" key={s.id}><input type="checkbox" checked={!off[s.id]} onChange={() => setOff({ ...off, [s.id]: !off[s.id] })} />{s.space} {s.label}</label>)}
    {k >= 0 ? <div class="btns"><progress value={k} max={1} aria-label="錄製進度" /><button type="button" onClick={() => stop.current?.abort()}>取消</button></div> : <button type="button" disabled={!use.length} onClick={run}>錄成影片（約 {Math.round(use.length * 4.5)} 秒）</button>}
    {out && <button type="button" class="primary" onClick={() => saveFile(`tour.${ext}`, out).catch(e => a.say(err(e)))}>下載影片（{ext.toUpperCase()}，{(out.size / 1e6).toFixed(1)} MB）</button>}
  </Section>;
}
