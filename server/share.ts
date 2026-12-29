import type { Layout, Project } from '../src/core/types';
import { drawPlan } from '../src/draw/plan';
import { Fail, json, mac, token } from './http';

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
type Snap = Pick<Project, 'rooms' | 'shell'> & { name: string; layout: Layout; no: number; date: string };

export async function makeShare(env: Env, studio: string, project: string, no: unknown, days: unknown, origin: string, now: number) {
  const row = await env.DB.prepare('SELECT json FROM projects WHERE studio_id = ? AND id = ?').bind(studio, project).first<{ json: string }>();
  if (!row) throw new Fail(404, 'gone', '找不到這個案子');
  const p = JSON.parse(row.json) as Project, v = p.versions.find(x => x.no === no);
  if (!v) throw new Fail(400, 'no_version', '先把配置存成版本，再分享');
  // 只留畫圖需要的；地址、需求、預算、對話都不放進去
  const s: Snap = { name: p.brief.name, rooms: p.rooms, shell: p.shell, layout: { ...v.layout, items: v.layout.items.map(({ note: _n, ...i }) => i) }, no: v.no, date: v.date };
  const t = token(), id = crypto.randomUUID(), end = now + (days === 7 || days === 90 ? days : 30) * 86_400_000;
  await env.DB.prepare('INSERT INTO shares (id, hash, studio_id, project_id, title, json, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(id, await mac(env.AUTH_SECRET, `share:${t}`), studio, project, `v${v.no}`, JSON.stringify(s), now, end).run();
  return json({ id, url: `${origin}/s/${t}`, expires: end });
}

const page = (title: string, inner: string, status = 200) => new Response(`<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8"><title>${esc(title)}</title><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><style>body{margin:0;background:#eceff0;color:#1c262b;font:16px/1.55 "PingFang TC","Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif}main{max-width:960px;margin:auto;padding:20px 12px 48px}h1{font-size:22px;margin:0}p{margin:4px 0 16px;color:#56646b}figure{margin:0;background:#fff;border:1px solid #d3dade;border-radius:12px;overflow:auto}svg{display:block;width:100%;height:auto}</style></head><body><main>${inner}</main></body></html>`, {
  status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" },
});

export async function showShare(env: Env, t: string, now: number) {
  const row = /^[\w-]{40,50}$/.test(t) ? await env.DB.prepare('SELECT json FROM shares WHERE hash = ? AND expires_at > ?').bind(await mac(env.AUTH_SECRET, `share:${t}`), now).first<{ json: string }>() : null;
  if (!row) return page('連結失效', '<h1>這個連結已經失效</h1><p>請跟設計師要一個新的連結。</p>', 404);
  const s = JSON.parse(row.json) as Snap, p = { brief: { name: s.name }, shell: s.shell, rooms: s.rooms, versions: [], constraints: [], draft: s.layout } as unknown as Project;
  return page(`${s.name} v${s.no}`, `<h1>${esc(s.name || '平面配置')}</h1><p>第 ${Number(s.no)} 版，${esc(s.date)}。單位公分，尺寸以現場丈量為準。</p><figure>${drawPlan(p, s.layout, { style: 'clean', version: `v${s.no}`, date: s.date }).svg}</figure>`);
}
