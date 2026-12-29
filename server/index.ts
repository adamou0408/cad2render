import { askCode, login, logout, mailOf, whoami, type User } from './auth';
import { claude, limitOf, monthOf, runAi, type Ask } from './ai';
import { body, Fail, input, json, throttle } from './http';
import { makeShare, showShare } from './share';

const PID = /^[\w-]{1,64}$/, KEY = /^[\w-]{1,64}:(?:base|shot:[\w-]{1,64})$/, IMG = ['image/jpeg', 'image/png', 'image/webp'];
interface Studio { id: string; name: string; plan: string; role: 'owner' | 'member' }
const nameOf = (v: unknown) => { const n = String(v ?? '').trim().slice(0, 60); if (!n) throw new Fail(400, 'bad_input', '請填工作室名稱'); return n; };

/** 目前在哪個工作室由每個請求自己帶，並確認真的是成員；開兩個分頁也不會存錯地方 */
async function studioOf(req: Request, env: Env, u: User): Promise<Studio> {
  const s = await env.DB.prepare('SELECT s.id, s.name, s.plan, m.role FROM members m JOIN studios s ON s.id = m.studio_id WHERE m.user_id = ? AND s.id = ?').bind(u.id, req.headers.get('x-studio') ?? '').first<Studio>();
  if (!s) throw new Fail(403, 'no_studio', '你不在這個工作室裡');
  return s;
}
const owner = (s: Studio) => { if (s.role !== 'owner') throw new Fail(403, 'owner_only', '只有負責人可以這樣做'); };

export async function handle(req: Request, env: Env, ctx: ExecutionContext, now = Date.now(), ask: Ask = claude(env)): Promise<Response> {
  const url = new URL(req.url), path = url.pathname, m = req.method, db = env.DB;
  if (path.startsWith('/s/') && m === 'GET') return showShare(env, path.slice(3), now);
  if (!path.startsWith('/api/')) return env.ASSETS.fetch(req);
  // 會改資料的請求只接受自己網站送來的
  if (m !== 'GET' && req.headers.get('origin') !== url.origin) throw new Fail(403, 'origin', '來源不對');
  const at = `${m} ${path.slice(5)}`;
  if (at === 'POST code') return askCode(req, env, now);
  if (at === 'POST login') return login(req, env, now);
  if (at === 'POST logout') return logout(req, env);

  const u = await whoami(req, env, now);
  if (at === 'GET me') {
    const [s, i] = await db.batch<Record<string, unknown>>([
      db.prepare('SELECT s.id, s.name, s.plan, m.role FROM members m JOIN studios s ON s.id = m.studio_id WHERE m.user_id = ? ORDER BY s.created_at').bind(u.id),
      db.prepare('SELECT s.id, s.name FROM invites i JOIN studios s ON s.id = i.studio_id WHERE i.email = ? AND i.expires_at > ?').bind(u.email, now)]);
    return json({ email: u.email, studios: s.results, invites: i.results });
  }
  if (at === 'POST studios') {
    const name = nameOf((await input(req)).name), id = crypto.randomUUID();
    const n = await db.prepare("SELECT count(*) AS n FROM members WHERE user_id = ? AND role = 'owner'").bind(u.id).first<{ n: number }>();
    if (n!.n >= 3) throw new Fail(400, 'too_many', '一個帳號最多開三個工作室');
    await db.batch([db.prepare('INSERT INTO studios (id, name, created_at) VALUES (?, ?, ?)').bind(id, name, now), db.prepare("INSERT INTO members (studio_id, user_id, role) VALUES (?, ?, 'owner')").bind(id, u.id)]);
    return json({ id });
  }
  if (at === 'POST join') {
    const id = String((await input(req)).studio ?? '');
    const ok = await db.prepare('DELETE FROM invites WHERE studio_id = ? AND email = ? AND expires_at > ? RETURNING studio_id').bind(id, u.email, now).first();
    if (!ok) throw new Fail(404, 'no_invite', '這個邀請失效了，請對方再邀一次');
    await db.prepare("INSERT INTO members (studio_id, user_id, role) VALUES (?, ?, 'member') ON CONFLICT DO NOTHING").bind(id, u.id).run();
    return json({ id });
  }

  const s = await studioOf(req, env, u);
  if (at === 'GET studio') {
    const [mem, inv, use] = await db.batch<Record<string, unknown>>([
      db.prepare('SELECT u.id, u.email, m.role FROM members m JOIN users u ON u.id = m.user_id WHERE m.studio_id = ? ORDER BY m.role DESC, u.email').bind(s.id),
      db.prepare('SELECT email FROM invites WHERE studio_id = ? AND expires_at > ? ORDER BY email').bind(s.id, now),
      db.prepare('SELECT calls FROM usage WHERE studio_id = ? AND month = ?').bind(s.id, monthOf(now))]);
    return json({ ...s, me: u.id, members: mem.results, invites: inv.results, used: use.results[0]?.calls ?? 0, limit: limitOf(s.plan) });
  }
  if (at === 'POST studio') { owner(s); await db.prepare('UPDATE studios SET name = ? WHERE id = ?').bind(nameOf((await input(req)).name), s.id).run(); return json({ ok: true }); }
  if (at === 'POST invites') {
    owner(s); const email = mailOf((await input(req)).email);
    if (await db.prepare('SELECT 1 FROM members m JOIN users u ON u.id = m.user_id WHERE m.studio_id = ? AND u.email = ?').bind(s.id, email).first()) throw new Fail(400, 'already', '他已經在工作室裡了');
    await db.prepare('INSERT INTO invites (studio_id, email, expires_at) VALUES (?1, ?2, ?3) ON CONFLICT DO UPDATE SET expires_at = ?3').bind(s.id, email, now + 14 * 86_400_000).run();
    return json({ ok: true });
  }
  if (at === 'POST invites/cancel') { owner(s); await db.prepare('DELETE FROM invites WHERE studio_id = ? AND email = ?').bind(s.id, mailOf((await input(req)).email)).run(); return json({ ok: true }); }
  if (at === 'POST members/remove') {
    const id = String((await input(req)).user ?? ''); if (id !== u.id) owner(s);
    // 最後一位負責人不能離開，不然工作室就沒人管了
    const r = await db.prepare("DELETE FROM members WHERE studio_id = ?1 AND user_id = ?2 AND (role = 'member' OR (SELECT count(*) FROM members WHERE studio_id = ?1 AND role = 'owner') > 1) RETURNING user_id").bind(s.id, id).first();
    if (!r) throw new Fail(400, 'last_owner', '工作室至少要有一位負責人');
    return json({ ok: true });
  }

  if (at === 'GET projects') {
    const r = await db.prepare('SELECT id, rev FROM projects WHERE studio_id = ? ORDER BY updated_at DESC').bind(s.id).all(); return json({ projects: r.results });
  }
  const one = /^projects\/([^/]+)(\/shares)?$/.exec(path.slice(5));
  if (one) {
    const id = one[1]; if (!PID.test(id)) throw new Fail(400, 'bad_id', '案子編號不對');
    if (one[2]) {
      if (m === 'GET') return json({ shares: (await db.prepare('SELECT id, title, expires_at AS expires FROM shares WHERE studio_id = ? AND project_id = ? AND expires_at > ? ORDER BY created_at DESC').bind(s.id, id, now).all()).results });
      if (m === 'POST') { const b = await input(req); return makeShare(env, s.id, id, b.no, b.days, url.origin, now); }
      if (m === 'DELETE') { await db.prepare('DELETE FROM shares WHERE id = ? AND studio_id = ? AND project_id = ?').bind(url.searchParams.get('id') ?? '', s.id, id).run(); return json({ ok: true }); }
    } else if (m === 'GET') {
      const r = await db.prepare('SELECT rev, json FROM projects WHERE studio_id = ? AND id = ?').bind(s.id, id).first<{ rev: number; json: string }>();
      if (!r) throw new Fail(404, 'gone', '找不到這個案子'); return json({ rev: r.rev, project: JSON.parse(r.json) });
    } else if (m === 'PUT') {
      const text = new TextDecoder().decode(await body(req, 1_800_000)), rev = Number(url.searchParams.get('rev'));
      let p: { id?: unknown; shell?: unknown; versions?: unknown; draft?: unknown; brief?: unknown; rooms?: unknown }; try { p = JSON.parse(text); } catch { throw new Fail(400, 'bad_input', '案子內容讀不懂'); }
      if (!p || p.id !== id || !p.shell || !p.draft || !p.brief || !Array.isArray(p.versions) || !Array.isArray(p.rooms) || !Number.isInteger(rev) || rev < 0) throw new Fail(400, 'bad_input', '案子內容不完整');
      const r = rev === 0
        ? await db.prepare('INSERT INTO projects (studio_id, id, rev, json, updated_at, updated_by) VALUES (?, ?, 1, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING rev').bind(s.id, id, text, now, u.id).first<{ rev: number }>()
        : await db.prepare('UPDATE projects SET rev = rev + 1, json = ?, updated_at = ?, updated_by = ? WHERE studio_id = ? AND id = ? AND rev = ? RETURNING rev').bind(text, now, u.id, s.id, id, rev).first<{ rev: number }>();
      if (!r) throw new Fail(409, 'conflict', '這個案子有人改過了'); return json({ rev: r.rev });
    } else if (m === 'DELETE') {
      const rev = Number(url.searchParams.get('rev')), gone = await db.prepare('DELETE FROM projects WHERE studio_id = ? AND id = ? AND rev = ? RETURNING id').bind(s.id, id, rev).first();
      if (!gone && await db.prepare('SELECT 1 FROM projects WHERE studio_id = ? AND id = ?').bind(s.id, id).first()) throw new Fail(409, 'conflict', '這個案子剛剛有人改過，先重新讀取再決定要不要刪');
      if (gone) { const l = await env.IMAGES.list({ prefix: `${s.id}/${id}:` }); if (l.objects.length) await env.IMAGES.delete(l.objects.map(o => o.key)); }
      return json({ ok: true });
    }
  }
  if (path.startsWith('/api/images/')) {
    let key = ''; try { key = decodeURIComponent(path.slice(12)); } catch { /* 下面會擋 */ }
    if (!KEY.test(key)) throw new Fail(400, 'bad_id', '圖片編號不對'); const full = `${s.id}/${key}`;
    if (m === 'GET') { const o = await env.IMAGES.get(full); if (!o) throw new Fail(404, 'gone', '沒有這張圖'); return new Response(o.body, { headers: { 'content-type': o.httpMetadata?.contentType ?? 'application/octet-stream', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } }); }
    if (m === 'PUT') { const type = req.headers.get('content-type') ?? ''; if (!IMG.includes(type)) throw new Fail(400, 'bad_image', '只能用 JPG、PNG 或 WebP 圖片'); await env.IMAGES.put(full, await body(req, 10_000_000), { httpMetadata: { contentType: type } }); return json({ ok: true }); }
    if (m === 'DELETE') { await env.IMAGES.delete(full); return json({ ok: true }); }
  }
  if (at === 'POST ai') { await throttle(db, `ai:${s.id}`, 20, 60, now); return runAi(req, env, ctx, s, now, ask); }
  throw new Fail(404, 'not_found', '沒有這個功能');
}

export default {
  async fetch(req, env, ctx) {
    try { return await handle(req, env, ctx); } catch (e) {
      if (e instanceof Fail) return json({ error: e.message, code: e.code }, e.status);
      console.error(JSON.stringify({ at: 'fetch', path: new URL(req.url).pathname.split('/').slice(0, 3).join('/'), error: (e as Error).message }));
      return json({ error: '伺服器出了點問題，請再試一次', code: 'server' }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
