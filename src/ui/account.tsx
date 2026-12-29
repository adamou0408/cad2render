import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { api, chosen, onSignedOut, useStudio, type Me, type Share, type StudioInfo } from '../server';
import { copy } from '../platform';
import { app, useApp } from '../state';
import { Confirm, err, Field, Section } from './kit';

const day = (t: number) => new Date(t).toLocaleDateString('zh-TW');
let me: Me | null = null;

/** 登入並選好工作室之後才開始讀案子 */
export function Gate({ children }: { children: ComponentChildren }) {
  const [step, setStep] = useState<'wait' | 'login' | 'studio' | 'in' | 'fail'>('wait'), [note, setNote] = useState('');
  const look = async () => {
    try {
      me = await api.me(); if (!me) return setStep('login');
      const s = me.studios.find(x => x.id === chosen()) ?? me.studios[0];
      if (!s) return setStep('studio');
      useStudio(s.id); setStep('in'); void app.start();
    } catch (e) { setNote(err(e)); setStep('fail'); }
  };
  useEffect(() => { onSignedOut(() => { app.say('登入過期了。先不要關掉這一頁，在另一個分頁登入後按「再存一次」'); }); void look(); }, []);
  if (step === 'in') return <>{children}</>;
  return <main class="gate"><h1>毛胚屋配置</h1>
    {step === 'wait' && <p class="empty">讀取中…</p>}
    {step === 'fail' && <Section title="連不上"><p>{note}</p><button type="button" onClick={() => void look()}>再試一次</button></Section>}
    {step === 'login' && <Login done={() => void look()} />}
    {step === 'studio' && <Start done={() => void look()} />}</main>;
}

function Login({ done }: { done: () => void }) {
  const [email, setEmail] = useState(''), [code, setCode] = useState(''), [sent, setSent] = useState(false), [busy, setBusy] = useState(false), [bad, setBad] = useState('');
  const go = async (e: Event) => {
    e.preventDefault(); setBusy(true); setBad('');
    try { if (sent) { await api.login(email, code); done(); } else { await api.code(email); setSent(true); } } catch (x) { setBad(err(x)); }
    setBusy(false);
  };
  return <Section title="登入" hint={sent ? `登入碼寄到 ${email} 了，10 分鐘內有效。` : '輸入 Email，我們寄一組登入碼給你。第一次登入會自動建立帳號。'}>
    <form class="stack" onSubmit={go}>
      {!sent ? <label class="field"><span>Email</span><input type="email" required autocomplete="email" value={email} onInput={(e: Event) => setEmail((e.target as HTMLInputElement).value)} /></label>
        : <label class="field"><span>登入碼</span><input inputMode="numeric" autocomplete="one-time-code" required maxLength={8} value={code} onInput={(e: Event) => setCode((e.target as HTMLInputElement).value)} /></label>}
      {bad && <p class="note warn" role="alert">{bad}</p>}
      <button type="submit" class="primary" disabled={busy}>{busy ? '請稍等…' : sent ? '登入' : '寄登入碼'}</button>
      {sent && <button type="button" class="ghost" onClick={() => { setSent(false); setCode(''); setBad(''); }}>換 Email 或重寄</button>}
    </form></Section>;
}

function Start({ done }: { done: () => void }) {
  const [name, setName] = useState(''), [bad, setBad] = useState('');
  const run = (f: () => Promise<{ id: string }>) => { f().then(r => { useStudio(r.id); done(); }).catch(e => setBad(err(e))); };
  return <>
    {me!.invites.map(i => <Section key={i.id} title={`${i.name} 邀你加入`}><button type="button" class="primary" onClick={() => run(() => api.join(i.id))}>加入</button></Section>)}
    <Section title="建立工作室" hint="案子和成員都放在工作室底下，之後可以邀同事進來。"><form class="stack" onSubmit={(e: Event) => { e.preventDefault(); run(() => api.create(name)); }}>
      <label class="field"><span>工作室名稱</span><input required maxLength={60} value={name} onInput={(e: Event) => setName((e.target as HTMLInputElement).value)} /></label>
      <button type="submit" class="primary">建立</button></form>{bad && <p class="note warn" role="alert">{bad}</p>}</Section></>;
}

/** 換工作室或登出前先把案子存好 */
const leave = async (f: () => Promise<unknown>) => {
  await app.flush(); if (app.save !== 'saved') return app.say('目前的案子還沒存好，先處理上面的提示');
  try { await f(); location.reload(); } catch (e) { app.say(err(e)); }
};

export function StudioPanel() {
  const a = useApp(), [s, setS] = useState<StudioInfo | null>(null), [mail, setMail] = useState('');
  const load = () => api.info().then(setS).catch(e => a.say(err(e)));
  useEffect(() => { void load(); }, []);
  const run = (f: () => Promise<unknown>, ok = '') => { f().then(() => { if (ok) a.say(ok); return load(); }).catch(e => a.say(err(e))); };
  if (!s) return null;
  const boss = s.role === 'owner';
  return <Section title={s.name} hint={`這個月 AI 用了 ${s.used} 次，上限 ${s.limit} 次。`}>
    {boss && <Field label="工作室名稱" value={s.name} onChange={v => run(() => api.rename(v))} />}
    {s.members.map(m => <div class="line" key={m.id}><span>{m.email}<small>{m.role === 'owner' ? '負責人' : '成員'}{m.id === s.me ? '，你' : ''}</small></span>{boss && m.id !== s.me && <Confirm ask="確定移除" onYes={() => run(() => api.kick(m.id))}>移除</Confirm>}</div>)}
    {s.invites.map(i => <div class="line" key={i.email}><span>{i.email}<small>已邀請，還沒加入</small></span>{boss && <button type="button" class="ghost" onClick={() => run(() => api.uninvite(i.email))}>取消</button>}</div>)}
    {boss && <form class="add" onSubmit={(e: Event) => { e.preventDefault(); run(async () => { await api.invite(mail); setMail(''); }, '邀好了。請他用這個 Email 登入，就會看到邀請'); }}><input type="email" required aria-label="同事的 Email" placeholder="同事的 Email" value={mail} onInput={(e: Event) => setMail((e.target as HTMLInputElement).value)} /><button type="submit">邀請</button></form>}
    {me!.invites.map(i => <div class="line" key={i.id}><span>{i.name} 邀你加入</span><button type="button" onClick={() => void leave(async () => useStudio((await api.join(i.id)).id))}>加入</button></div>)}
    <div class="btns">{me!.studios.filter(x => x.id !== s.id).map(x => <button type="button" key={x.id} onClick={() => void leave(async () => useStudio(x.id))}>換到 {x.name}</button>)}
      <button type="button" class="ghost" onClick={() => void leave(() => api.logout())}>登出</button></div>
  </Section>;
}

export function SharePanel() {
  const a = useApp(), p = a.p, [list, setList] = useState<Share[]>([]), [no, setNo] = useState(p.baseNo), [url, setUrl] = useState(''), [busy, setBusy] = useState(false);
  const load = () => api.shares(p.id).then(setList).catch(() => {});
  useEffect(() => { void load(); }, [p.id]);
  const vs = [...p.versions].reverse(), pick = vs.some(v => v.no === no) ? no : vs[0]?.no;
  const make = async () => {
    setBusy(true); setUrl('');
    try { await a.flush(); if (a.save !== 'saved') throw new Error('案子還沒存好，先處理上面的提示'); const r = await api.share(p.id, pick!, 30); setUrl(r.url); await load(); } catch (e) { a.say(err(e)); }
    setBusy(false);
  };
  return <Section title="給客戶看" hint="產生一個只能看的連結，30 天後失效。只有平面圖、案名和版本，不含地址、需求和預算。">
    {!vs.length ? <p class="empty">先到「配置」頁存一版，再來分享。</p> : <div class="add"><select aria-label="要分享的版本" value={pick} onChange={(e: Event) => setNo(Number((e.target as HTMLSelectElement).value))}>{vs.map(v => <option key={v.id} value={v.no}>v{v.no} {v.note}</option>)}</select><button type="button" class="primary" disabled={busy} onClick={() => void make()}>{busy ? '產生中…' : '產生連結'}</button></div>}
    {url && <div class="note"><p>{url}</p><button type="button" onClick={() => void copy(url).then(ok => a.say(ok ? '複製好了' : '複製不了，請長按連結'))}>複製</button><p class="hint">連結只會顯示這一次，請先複製。</p></div>}
    {list.map(s => <div class="line" key={s.id}><span>{s.title}<small>{day(s.expires)} 失效</small></span><Confirm ask="確定停用" onYes={() => { api.unshare(p.id, s.id).then(load).catch(e => a.say(err(e))); }}>停用</Confirm></div>)}
  </Section>;
}
