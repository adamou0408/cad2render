import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import './style.css';
import { app, useApp } from './state';
import { Home } from './ui/home';
import { Plan } from './ui/plan';
import { Three } from './ui/three';
import { Sheets } from './ui/sheets';
import { Budget } from './ui/budget';
import { Gate } from './ui/account';
import { SAAS } from './server';

const TABS = [['home', '案子', 'M4 11l8-7 8 7v9H4z'], ['plan', '配置', 'M4 4h16v16H4zM4 12h8M12 4v10M12 18v2'], ['three', '3D', 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5'], ['sheets', '出圖', 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6'], ['budget', '預算', 'M4 6h16v13H4zM4 10h16M15 15h2']] as const;
type Tab = (typeof TABS)[number][0];
const fromHash = (): Tab => (TABS.find(t => t[0] === location.hash.slice(1))?.[0] ?? 'home');
const SAVE = { loading: '讀取中', saved: '已儲存', dirty: '待儲存', saving: '儲存中', conflict: '有衝突', error: '沒存成功' };

/** 用 popover 才會浮在對話框之上 */
function Toast({ text }: { text: string }) {
  const r = useRef<HTMLDivElement>(null);
  useEffect(() => { const e = r.current!; try { e.hidePopover?.(); if (text) e.showPopover?.(); } catch { /* 舊瀏覽器沒有 popover，照樣顯示在頁面上 */ } }, [text]);
  return <div ref={r} popover="manual" class="toast" role="status">{text}</div>;
}

function Shell() {
  const a = useApp(), [tab, setTab] = useState<Tab>(fromHash());
  const go = (t: string) => { setTab(t as Tab); history.replaceState(null, '', `#${t}`); scrollTo(0, 0); };
  useEffect(() => {
    const h = () => setTab(fromHash()), hide = () => { if (document.visibilityState === 'hidden') void a.flush(); };
    addEventListener('hashchange', h); document.addEventListener('visibilitychange', hide);
    return () => { removeEventListener('hashchange', h); document.removeEventListener('visibilitychange', hide); };
  }, []);
  const loading = a.save === 'loading';
  return <>
    <header class="top"><h1>{loading ? '毛胚屋配置' : a.p.brief.name || '未命名案子'}</h1><small class={a.save === 'error' || a.save === 'conflict' ? 'bad' : ''} role="status">{SAVE[a.save]}{a.save === 'saved' && a.store?.where === 'local' ? '（這台裝置）' : ''}</small></header>
    {a.saveNote && <div class="note warn bar"><p>{a.saveNote}</p><div class="btns">{a.save === 'conflict' ? <><button type="button" onClick={() => void a.reload()}>載入較新的</button><button type="button" onClick={() => void a.flush(true)}>用這台的蓋過去</button></> : <><button type="button" onClick={() => void a.reload()}>重新讀取</button>{!a.saveNote.startsWith('讀不到') && <button type="button" onClick={() => void a.flush()}>再存一次</button>}</>}</div></div>}
    <main key={a.p.id + tab}>{loading ? <p class="empty center">讀取你的案子…</p> : tab === 'home' ? <Home go={go} /> : tab === 'plan' ? <Plan /> : tab === 'three' ? <Three /> : tab === 'sheets' ? <Sheets /> : <Budget />}</main>
    <nav class="bottom" aria-label="主要功能">{TABS.map(([k, t, d]) => <button type="button" key={k} aria-current={tab === k ? 'page' : undefined} onClick={() => go(k)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>{t}</button>)}</nav>
    <Toast text={a.toast} />
  </>;
}

render(SAAS ? <Gate><Shell /></Gate> : <Shell />, document.getElementById('app')!);
if (!SAAS) void app.start();
