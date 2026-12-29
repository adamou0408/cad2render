import type { Project, Version } from './core/types';
import { SAAS, serverAi, serverImages, serverStore } from './server';

/** claude.ai artifact 的能力；單獨開啟時沒有，改用瀏覽器本機儲存。 */
type Snap = { exists: boolean; data(): Record<string, unknown> | undefined; metadata?: { fromCache?: boolean }; id?: string };
interface Db {
  doc(p: string): { get(): Promise<Snap>; set(v: unknown): Promise<unknown>; delete(): Promise<unknown> };
  collection(p: string): { get(): Promise<{ docs: Snap[]; metadata?: { fromCache?: boolean } }> };
}
type Msg = { role: 'user' | 'assistant'; content: string };
interface SampleOpts { images?: Blob[]; webSearch?: boolean; cache?: boolean; signal?: AbortSignal; onText?: (t: { text: string }) => void }
interface Sample {
  (input: string | Msg[], o?: SampleOpts): Promise<{ text: string; sources?: { url: string; title: string }[] }>;
  json(input: string | Msg[], o?: SampleOpts): Promise<unknown>;
  limits(): Promise<{ images?: unknown; webSearch?: unknown }>;
}
interface Downloads { save(o: { filename: string; data: Blob }): Promise<unknown> }
declare global { interface Window { claude?: { use(n: string): Promise<unknown> } } }

const use = async <T,>(name: string): Promise<T | null> => {
  try { return ((await window.claude?.use(name)) as T) ?? null; } catch { return null; }
};
export const hosted = () => !!window.claude;

// ── 儲存 ──
export interface Store {
  where: 'cloud' | 'local';
  load(): Promise<Project[]>;
  save(p: Project, known: string): Promise<'ok' | 'conflict'>;
  remove(p: Project): Promise<void>;
}

const limit = <T,>(p: Promise<T>, ms = 10_000) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('讀取逾時')), ms))]);
const LS = 'cad2render:projects';

const local: Store = {
  where: 'local',
  async load() { return JSON.parse(localStorage.getItem(LS) ?? '[]') as Project[]; },
  async save(p) {
    const all = (await local.load()).filter(x => x.id !== p.id);
    localStorage.setItem(LS, JSON.stringify([...all, p]));
    return 'ok';
  },
  async remove(p) { localStorage.setItem(LS, JSON.stringify((await local.load()).filter(x => x.id !== p.id))); },
};

function cloud(db: Db, uid: string): Store {
  const root = `data/users/${uid}`, saved = new Map<string, string>();
  const vdoc = (pid: string, v: string) => db.doc(`${root}/${pid}/versions/${v}`);
  const parse = <T,>(s: Snap) => JSON.parse(String(s.data()!.json)) as T;
  return {
    where: 'cloud',
    async load() {
      const list = await limit(db.collection(root).get());
      if (!list.docs.length && list.metadata?.fromCache) throw new Error('還沒連上雲端');
      return Promise.all(list.docs.filter(d => d.data()?.json).map(async d => {
        const p = parse<Project>(d);
        const vs = await limit(db.collection(`${root}/${p.id}/versions`).get());
        p.versions = vs.docs.filter(v => v.data()?.json).map(v => { const x = parse<Version>(v); saved.set(`${p.id}/${x.id}`, JSON.stringify(x)); return x; }).sort((a, b) => a.no - b.no);
        return p;
      }));
    },
    async save(p, known) {
      const ref = db.doc(`${root}/${p.id}`), now = await limit(ref.get());
      const remote = now.exists ? String(now.data()?.updatedAt ?? '') : '';
      if (now.exists && remote !== known) return 'conflict';
      // 版本各自一份文件，內容沒變就不重寫
      for (const v of p.versions) {
        const k = `${p.id}/${v.id}`, json = JSON.stringify(v);
        if (saved.get(k) === json) continue;
        await vdoc(p.id, v.id).set({ json, no: v.no }); saved.set(k, json);
      }
      await ref.set({ json: JSON.stringify({ ...p, versions: [] }), name: p.brief.name, updatedAt: p.updatedAt });
      return 'ok';
    },
    async remove(p) {
      for (const v of p.versions) await vdoc(p.id, v.id).delete();
      await db.doc(`${root}/${p.id}`).delete();
    },
  };
}

export async function openStore(): Promise<Store> {
  if (SAAS) return serverStore();
  if (!hosted()) return local;
  const [db, user] = await Promise.all([use<Db>('db'), use<{ id(): Promise<string | null> }>('user')]);
  const uid = db && user ? await user.id() : null;
  return db && uid ? cloud(db, uid) : local;
}

// ── 圖片（底圖、AI 效果圖）只存在這台裝置 ──
const mem = new Map<string, Blob>();
let idb: Promise<IDBDatabase | null> | null = null;
const openIdb = () => (idb ??= new Promise(res => {
  try {
    const r = indexedDB.open('cad2render', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('img');
    r.onsuccess = () => res(r.result); r.onerror = () => res(null);
  } catch { res(null); }
}));
const seeds = new Map<string, string>();
export const images = {
  /** 隨頁面附上的圖；裝置上沒有存過才用 */
  seed(k: string, dataUrl: string) { seeds.set(k, dataUrl); },
  async put(k: string, b: Blob) {
    if (SAAS) { await serverImages.put(k, b); mem.set(k, b); return true; }
    mem.set(k, b);
    const d = await openIdb(); if (!d) return false;
    const buf = await b.arrayBuffer();
    return new Promise<boolean>(res => { const t = d.transaction('img', 'readwrite'); t.objectStore('img').put({ buf, type: b.type }, k); t.oncomplete = () => res(true); t.onerror = t.onabort = () => res(false); });
  },
  async get(k: string): Promise<Blob | null> {
    // 同事可能換過圖，每次都跟伺服器拿
    if (SAAS) { try { return await serverImages.get(k); } catch { return mem.get(k) ?? null; } }
    if (mem.has(k)) return mem.get(k)!;
    const s = seeds.get(k);
    if (s) { const [h, body] = s.split(','), bin = atob(body); const b = new Blob([Uint8Array.from(bin, c => c.charCodeAt(0))], { type: /data:([^;]+)/.exec(h)?.[1] }); mem.set(k, b); return b; }
    const d = await openIdb(); if (!d) return null;
    return new Promise(res => { const r = d.transaction('img').objectStore('img').get(k); r.onsuccess = () => { const v = r.result as { buf: ArrayBuffer; type: string } | undefined; const b = v ? new Blob([v.buf], { type: v.type }) : null; if (b) mem.set(k, b); res(b); }; r.onerror = () => res(null); });
  },
  async del(k: string) { mem.delete(k); if (SAAS) return serverImages.del(k); seeds.delete(k); const d = await openIdb(); d?.transaction('img', 'readwrite').objectStore('img').delete(k); },
};

// ── 下載 ──
let dl: Promise<Downloads | null> | null = null;
export async function saveFile(filename: string, data: Blob): Promise<boolean> {
  if (hosted()) {
    const d = await (dl ??= use<Downloads>('downloads'));
    if (!d) throw new Error('這個畫面不能下載檔案');
    try { await d.save({ filename, data }); return true; } catch (e) { if ((e as { code?: string }).code === 'declined') return false; throw new Error('下載沒有完成，請再按一次'); }
  }
  const a = document.createElement('a'), u = URL.createObjectURL(data);
  a.href = u; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(u), 30_000);
  return true;
}

// ── 問 Claude ──
export interface Ai { json<T>(prompt: string, images?: Blob[]): Promise<T>; search<T>(prompt: string): Promise<T>; canSee: boolean; canSearch: boolean }
const AI_ERR: Record<string, string> = { not_granted: '還沒有允許這一頁使用 Claude', rate_limited: '用量到上限了，過一陣子再試' };
export async function openAi(): Promise<Ai | null> {
  if (SAAS) return serverAi;
  const s = await use<Sample>('sample');
  if (!s) return null;
  let l: { images?: unknown; webSearch?: unknown } = {};
  try { l = await s.limits(); } catch { /* 沒有上限資訊時，當作不支援圖片與搜尋 */ }
  const run = async <T,>(q: string, o: SampleOpts) => {
    try { return (await s.json(q, { cache: false, ...o })) as T; }
    catch (e) { throw new Error(AI_ERR[(e as { code?: string }).code ?? ''] ?? 'Claude 這次沒有回覆成功，請再試一次'); }
  };
  return { canSee: !!l.images, canSearch: !!l.webSearch, json: (q, imgs) => run(q, imgs?.length ? { images: imgs } : {}), search: q => run(q, { webSearch: true }) };
}

export async function copy(t: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(t); return true; } catch {
    const a = document.createElement('textarea'); a.value = t; a.style.position = 'fixed'; a.style.opacity = '0'; document.body.append(a); a.select();
    const ok = document.execCommand('copy'); a.remove(); return ok;
  }
}
