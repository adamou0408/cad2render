export class Fail extends Error { constructor(public status: number, public code: string, message: string) { super(message); } }
export const json = (v: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });

/** 讀取內容並限制大小；不相信 content-length */
export async function body(req: Request, max: number): Promise<Uint8Array<ArrayBuffer>> {
  const big = () => new Fail(413, 'too_big', '資料太大了');
  if (Number(req.headers.get('content-length') ?? 0) > max) throw big();
  const parts: Uint8Array[] = []; let n = 0;
  const r = req.body?.getReader();
  while (r) { const { done, value } = await r.read(); if (done) break; n += value.byteLength; if (n > max) { await r.cancel(); throw big(); } parts.push(value); }
  const out = new Uint8Array(n); let at = 0; for (const p of parts) { out.set(p, at); at += p.byteLength; }
  return out;
}
export async function input(req: Request, max = 20_000): Promise<Record<string, unknown>> {
  try { const v: unknown = JSON.parse(new TextDecoder().decode(await body(req, max))); if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>; } catch (e) { if (e instanceof Fail) throw e; }
  throw new Fail(400, 'bad_input', '送出的內容讀不懂');
}
const enc = new TextEncoder();
const b64 = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString('base64url');
export const token = () => b64(crypto.getRandomValues(new Uint8Array(32)));
export async function mac(secret: string, text: string): Promise<string> {
  if (!secret || secret.length < 16) throw new Fail(500, 'config', '伺服器還沒設定好');
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64(await crypto.subtle.sign('HMAC', k, enc.encode(text)));
}
/** 固定時間比對 */
export function same(a: string, b: string): boolean {
  const x = enc.encode(a), y = enc.encode(b); if (x.length !== y.length) return false;
  let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i]; return d === 0;
}
/** 同一個 key 在一段時間內最多幾次 */
export async function throttle(db: D1Database, key: string, max: number, seconds: number, now: number) {
  const r = await db.prepare('INSERT INTO hits (key, n, resets_at) VALUES (?1, 1, ?2) ON CONFLICT(key) DO UPDATE SET n = CASE WHEN resets_at <= ?3 THEN 1 ELSE n + 1 END, resets_at = CASE WHEN resets_at <= ?3 THEN ?2 ELSE resets_at END RETURNING n').bind(key, now + seconds * 1000, now).first<{ n: number }>();
  if ((r?.n ?? 1) > max) throw new Fail(429, 'slow_down', '試太多次了，過一陣子再試');
}
