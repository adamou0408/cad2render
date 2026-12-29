import { Fail, input, json, mac, same, throttle, token } from './http';

const DAY = 86_400_000, COOKIE = '__Host-sid', CODE_MS = 10 * 60_000, SESSION_MS = 30 * DAY;
export interface User { id: string; email: string }

const mailOf = (v: unknown) => { const e = String(v ?? '').trim().toLowerCase(); if (e.length > 200 || !/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(e)) throw new Fail(400, 'bad_email', 'Email 格式不對'); return e; };
export { mailOf };
const cookie = (v: string, age: number) => `${COOKIE}=${v}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
const sid = (req: Request) => new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]{20,80})`).exec(req.headers.get('cookie') ?? '')?.[1] ?? '';

async function send(env: Env, to: string, code: string) {
  if (env.DEV === '1') { console.log(`登入碼 ${to} ${code}`); return; }
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) throw new Fail(503, 'config', '寄信服務還沒設定好，暫時不能登入');
  const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject: `登入碼 ${code}`, text: `你的登入碼是 ${code}，10 分鐘內有效。\n如果不是你要登入，不用理會這封信。` }) });
  if (!r.ok) { console.error(JSON.stringify({ at: 'mail', status: r.status })); throw new Fail(502, 'mail', '登入信寄不出去，請再試一次'); }
}

/** 測試期只開放名單上的 Email，和被工作室邀請的人。沒設定名單就誰都不能登入；* 代表全部開放 */
async function admitted(env: Env, email: string, now: number) {
  const list = (env.ALLOW_EMAILS ?? '').toLowerCase().split(/[\s,;]+/).filter(Boolean);
  if (env.DEV === '1' || list.includes('*') || list.includes(email)) return;
  if (await env.DB.prepare('SELECT 1 FROM invites WHERE email = ?1 AND expires_at > ?2 UNION SELECT 1 FROM members m JOIN users u ON u.id = m.user_id WHERE u.email = ?1').bind(email, now).first()) return;
  throw new Fail(403, 'closed', '目前是測試版，只開放受邀的 Email');
}

export async function askCode(req: Request, env: Env, now: number) {
  const email = mailOf((await input(req)).email), ip = req.headers.get('cf-connecting-ip') ?? 'local';
  await throttle(env.DB, `ip:${await mac(env.AUTH_SECRET, ip)}`, 20, 3600, now);
  await admitted(env, email, now);
  await throttle(env.DB, `code:${email}`, 5, 3600, now);
  // 6 位數，去掉取餘數造成的偏差
  let n: number; do { n = crypto.getRandomValues(new Uint32Array(1))[0]; } while (n >= 4_294_000_000);
  const code = String(n % 1_000_000).padStart(6, '0');
  await env.DB.prepare('INSERT INTO codes (email, hash, expires_at, tries) VALUES (?1, ?2, ?3, 0) ON CONFLICT(email) DO UPDATE SET hash = ?2, expires_at = ?3, tries = 0').bind(email, await mac(env.AUTH_SECRET, `code:${email}:${code}`), now + CODE_MS).run();
  await send(env, email, code);
  return json({ ok: true });
}

export async function login(req: Request, env: Env, now: number) {
  const b = await input(req), email = mailOf(b.email), code = String(b.code ?? '').replace(/\D/g, '');
  await throttle(env.DB, `try:${await mac(env.AUTH_SECRET, req.headers.get('cf-connecting-ip') ?? 'local')}`, 40, 3600, now);
  // 先扣一次機會再比對，同時送很多個也只有五次
  const row = await env.DB.prepare('UPDATE codes SET tries = tries + 1 WHERE email = ? AND tries < 5 AND expires_at > ? RETURNING hash').bind(email, now).first<{ hash: string }>();
  const wrong = () => new Fail(400, 'bad_code', '登入碼不對或過期了');
  if (!row || !same(row.hash, await mac(env.AUTH_SECRET, `code:${email}:${code}`))) throw wrong();
  const used = await env.DB.prepare('DELETE FROM codes WHERE email = ? AND hash = ? RETURNING email').bind(email, row.hash).first();
  if (!used) throw wrong();
  await env.DB.prepare('INSERT INTO users (id, email, created_at) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING').bind(crypto.randomUUID(), email, now).run();
  const u = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first<{ id: string }>(), t = token();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO sessions (hash, user_id, expires_at) VALUES (?, ?, ?)').bind(await mac(env.AUTH_SECRET, `sid:${t}`), u!.id, now + SESSION_MS),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now), env.DB.prepare('DELETE FROM codes WHERE expires_at < ?').bind(now), env.DB.prepare('DELETE FROM hits WHERE resets_at < ?').bind(now),
  ]);
  return json({ ok: true }, 200, { 'set-cookie': cookie(t, SESSION_MS / 1000) });
}

export async function whoami(req: Request, env: Env, now: number): Promise<User> {
  const t = sid(req), u = t ? await env.DB.prepare('SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ? AND s.expires_at > ?').bind(await mac(env.AUTH_SECRET, `sid:${t}`), now).first<User>() : null;
  if (!u) throw new Fail(401, 'signed_out', '請先登入');
  return u;
}
export async function logout(req: Request, env: Env) {
  const t = sid(req); if (t) await env.DB.prepare('DELETE FROM sessions WHERE hash = ?').bind(await mac(env.AUTH_SECRET, `sid:${t}`)).run();
  return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });
}
