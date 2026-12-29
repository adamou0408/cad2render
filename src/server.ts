// 自己架的雲端版：登入、工作室、案子、圖片與 AI 都走 /api。個人版（單一 HTML、claude.ai artifact）不會用到。
import type { Project } from './core/types';
import type { Ai, Store } from './platform';

export const SAAS = import.meta.env.MODE === 'saas';
export interface Studio { id: string; name: string; plan: string; role: 'owner' | 'member' }
export interface Me { email: string; studios: Studio[]; invites: { id: string; name: string }[] }
export interface StudioInfo extends Studio { me: string; members: { id: string; email: string; role: Studio['role'] }[]; invites: { email: string }[]; used: number; limit: number }
export interface Share { id: string; title: string; expires: number }

export class ApiError extends Error { constructor(public code: string, message: string) { super(message); } }
let studio = '', signedOut = () => {};
export const onSignedOut = (f: () => void) => { signedOut = f; };
const PICK = 'cad2render:studio';
export const chosen = () => { try { return localStorage.getItem(PICK) ?? ''; } catch { return ''; } };
export const useStudio = (id: string) => { studio = id; try { localStorage.setItem(PICK, id); } catch { /* 無痕模式存不了，下次再選 */ } };

async function call(method: string, path: string, data?: unknown): Promise<Response> {
  const raw = data instanceof Blob || data instanceof FormData || typeof data === 'string';
  let r: Response;
  try { r = await fetch(`/api/${path}`, { method, credentials: 'same-origin', headers: { 'x-studio': studio, ...(data instanceof Blob ? { 'content-type': data.type } : data && !raw ? { 'content-type': 'application/json' } : {}) }, body: data === undefined ? undefined : raw ? (data as BodyInit) : JSON.stringify(data) }); }
  catch { throw new ApiError('offline', '連不上網路'); }
  if (r.ok) return r;
  const e = (await r.json().catch(() => ({}))) as { code?: string; error?: string };
  if (r.status === 401 && path !== 'me') signedOut();
  throw new ApiError(e.code ?? 'server', e.error ?? '連線有問題，請再試一次');
}
const get = async <T,>(p: string) => (await call('GET', p)).json() as Promise<T>;
const post = async <T,>(p: string, d: unknown = {}) => (await call('POST', p, d)).json() as Promise<T>;

export const api = {
  me: () => get<Me>('me').catch(e => { if ((e as ApiError).code === 'signed_out') return null; throw e; }),
  code: (email: string) => post('code', { email }), login: (email: string, code: string) => post('login', { email, code }), logout: () => post('logout'),
  create: (name: string) => post<{ id: string }>('studios', { name }), join: (id: string) => post<{ id: string }>('join', { studio: id }),
  info: () => get<StudioInfo>('studio'), rename: (name: string) => post('studio', { name }),
  invite: (email: string) => post('invites', { email }), uninvite: (email: string) => post('invites/cancel', { email }), kick: (user: string) => post('members/remove', { user }),
  shares: (id: string) => get<{ shares: Share[] }>(`projects/${id}/shares`).then(r => r.shares), share: (id: string, no: number, days: number) => post<{ url: string }>(`projects/${id}/shares`, { no, days }), unshare: (id: string, s: string) => call('DELETE', `projects/${id}/shares?id=${s}`),
};

/** 每個案子記住讀到的 rev，存檔時帶回去比對 */
export function serverStore(): Store {
  const revs = new Map<string, number>();
  return {
    where: 'cloud',
    async load() {
      const { projects } = await get<{ projects: { id: string }[] }>('projects'), out: Project[] = [];
      for (let i = 0; i < projects.length; i += 6) out.push(...(await Promise.all(projects.slice(i, i + 6).map(async q => { const r = await get<{ rev: number; project: Project }>(`projects/${q.id}`); revs.set(q.id, r.rev); return r.project; }))));
      for (const id of [...revs.keys()]) if (!projects.some(q => q.id === id)) revs.delete(id);
      return out;
    },
    async save(p) {
      try { const r = (await (await call('PUT', `projects/${p.id}?rev=${revs.get(p.id) ?? 0}`, JSON.stringify(p))).json()) as { rev: number }; revs.set(p.id, r.rev); return 'ok'; }
      catch (e) { if ((e as ApiError).code === 'conflict') return 'conflict'; throw e; }
    },
    async remove(p) { if (!revs.has(p.id)) return; await call('DELETE', `projects/${p.id}?rev=${revs.get(p.id)}`); revs.delete(p.id); },
  };
}

const ask = async <T,>(prompt: string, images: Blob[], search: boolean): Promise<T> => {
  const f = new FormData(); f.set('prompt', prompt); if (search) f.set('search', '1'); images.forEach((b, i) => f.append('image', b, `${i}`));
  const r = await call('POST', 'ai', f); let v: { data?: T; error?: string };
  try { v = await r.json(); } catch { throw new Error('連線中斷了，請再試一次'); }
  if (v.data === undefined) throw new Error(v.error ?? 'AI 這次沒有回覆成功，請再試一次');
  return v.data;
};
export const serverAi: Ai = { canSee: true, canSearch: true, json: (q, i = []) => ask(q, i, false), search: q => ask(q, [], true) };

export const serverImages = {
  put: async (k: string, b: Blob) => { await call('PUT', `images/${encodeURIComponent(k)}`, b); },
  get: async (k: string) => { try { return await (await call('GET', `images/${encodeURIComponent(k)}`)).blob(); } catch (e) { if ((e as ApiError).code === 'gone') return null; throw e; } },
  del: async (k: string) => { await call('DELETE', `images/${encodeURIComponent(k)}`); },
};
