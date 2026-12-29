import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { getPlatformProxy, type PlatformProxy } from 'wrangler';
import worker, { handle } from '../index';
import { pickJson, type Ask } from '../ai';
import { Fail, json } from '../http';
import { sampleProject } from '../../src/core/demo';

// 用 Cloudflare 本機模擬的 D1 和 R2，跟正式環境同一套 SQLite 行為
const O = 'https://x.test'; let px: PlatformProxy<Env>, env: Env, codes: string[] = [], waits: Promise<unknown>[] = [], T = Date.UTC(2027, 0, 5);
const ctx = { waitUntil: (p: Promise<unknown>) => { waits.push(p); }, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
const answer: Ask = async () => ({ text: '{"ok":1}', stop: 'end_turn', input: 100, output: 20 });
let ask: Ask = answer;
interface Who { cookie: string; studio: string }
async function hit(method: string, path: string, o: { who?: Who; body?: BodyInit; json?: unknown; headers?: Record<string, string> } = {}) {
  const req = new Request(`${O}${path}`, { method, headers: { origin: O, cookie: o.who?.cookie ?? '', 'x-studio': o.who?.studio ?? '', ...o.headers }, body: o.body ?? (o.json === undefined ? undefined : JSON.stringify(o.json)) });
  try { return await handle(req, env, ctx, T, ask); } catch (e) { if (e instanceof Fail) return json({ error: e.message, code: e.code }, e.status); throw e; }
}
const data = async (r: Response | Promise<Response>) => (await (await r).json()) as Record<string, any>;
async function signIn(email: string): Promise<Who> {
  await hit('POST', '/api/code', { json: { email } });
  const r = await hit('POST', '/api/login', { json: { email, code: codes.at(-1) } });
  expect(r.status).toBe(200); return { cookie: r.headers.get('set-cookie')!.split(';')[0], studio: '' };
}
async function boss(email = 'a@x.tw') { const w = await signIn(email); w.studio = (await data(hit('POST', '/api/studios', { who: w, json: { name: '甲' } }))).id; return w; }
const put = (who: Who, p: unknown, rev: number) => hit('PUT', `/api/projects/demo-home?rev=${rev}`, { who, json: p });
const tables = ['shares', 'usage', 'projects', 'invites', 'members', 'studios', 'sessions', 'codes', 'users', 'hits'];

beforeAll(async () => {
  px = await getPlatformProxy<Env>({ configPath: 'wrangler.jsonc', persist: false });
  env = { ...px.env, DEV: '1', AUTH_SECRET: 'test-secret-0123456789', ANTHROPIC_API_KEY: '', RESEND_API_KEY: '', MAIL_FROM: '', ALLOW_EMAILS: '' };
  for (const q of readFileSync('server/migrations/0001_init.sql', 'utf8').replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean)) await env.DB.prepare(q).run();
  const log = console.log; console.log = (...a: unknown[]) => { const m = /^登入碼 \S+ (\d{6})$/.exec(String(a[0])); if (m) codes.push(m[1]); else log(...a); };
}, 30000);
afterAll(() => px.dispose());
beforeEach(async () => { ask = answer; waits = []; await env.DB.batch(tables.map(t => env.DB.prepare(`DELETE FROM ${t}`))); });

describe('登入', () => {
  it('登入碼只能用一次', async () => {
    await signIn('a@x.tw'); expect((await hit('POST', '/api/login', { json: { email: 'a@x.tw', code: codes.at(-1) } })).status).toBe(400);
  });
  it('同時猜很多次，也只有五次機會', async () => {
    await hit('POST', '/api/code', { json: { email: 'a@x.tw' } }); const good = codes.at(-1)!, bad = good === '000000' ? '111111' : '000000';
    await Promise.all(Array.from({ length: 8 }, () => hit('POST', '/api/login', { json: { email: 'a@x.tw', code: bad } })));
    expect((await hit('POST', '/api/login', { json: { email: 'a@x.tw', code: good } })).status).toBe(400);
  });
  it('過期的登入碼不能用', async () => {
    await hit('POST', '/api/code', { json: { email: 'a@x.tw' } }); const t = T; T += 11 * 60_000;
    expect((await hit('POST', '/api/login', { json: { email: 'a@x.tw', code: codes.at(-1) } })).status).toBe(400); T = t;
  });
  it('同一個信箱一小時最多寄五次', async () => {
    const r = []; for (let i = 0; i < 6; i++) r.push((await hit('POST', '/api/code', { json: { email: 'a@x.tw' } })).status); expect(r).toEqual([200, 200, 200, 200, 200, 429]);
  });
  it('登出後 cookie 失效；沒登入什麼都讀不到', async () => {
    const w = await boss(); await hit('POST', '/api/logout', { who: w });
    for (const p of ['/api/me', '/api/projects', '/api/studio', '/api/images/demo-home%3Abase']) expect((await hit('GET', p, { who: w })).status).toBe(401);
  });
  it('別的網站送來的請求不收', async () => {
    const w = await boss(); expect((await hit('POST', '/api/studio', { who: w, json: { name: '駭' }, headers: { origin: 'https://evil.test' } })).status).toBe(403);
  });
  it('資料庫裡看不到登入碼和 cookie 原文', async () => {
    const w = await signIn('a@x.tw'); const s = await env.DB.prepare('SELECT hash FROM sessions').first<{ hash: string }>(); expect(w.cookie).not.toContain(s!.hash);
  });
});

it('測試期只有名單上和被邀請的人能登入', async () => {
  const a = await boss(); await hit('POST', '/api/invites', { who: a, json: { email: 'b@x.tw' } });
  const was = env; env = { ...env, DEV: '', ALLOW_EMAILS: 'boss@x.tw' } as Env; const ask1 = async (email: string) => (await hit('POST', '/api/code', { json: { email } })).status;
  try { expect(await ask1('stranger@x.tw')).toBe(403); for (const e of ['Boss@x.tw', 'a@x.tw', 'b@x.tw']) expect(await ask1(e)).toBe(503); env = { ...env, ALLOW_EMAILS: '' }; expect(await ask1('boss@x.tw')).toBe(403); } finally { env = was; }
});

describe('工作室隔離', () => {
  it('不是成員就碰不到別家的案子、圖片、成員、AI 和分享', async () => {
    const a = await boss(), p = sampleProject(); await put(a, p, 0);
    await hit('PUT', '/api/images/demo-home%3Abase', { who: a, body: new Uint8Array([1]), headers: { 'content-type': 'image/png' } });
    const b = await boss('b@x.tw'), spy = { ...b, studio: a.studio };
    for (const [m, path] of [['GET', '/api/projects'], ['GET', '/api/projects/demo-home'], ['DELETE', '/api/projects/demo-home?rev=1'], ['GET', '/api/images/demo-home%3Abase'], ['GET', '/api/studio'], ['GET', '/api/projects/demo-home/shares'], ['POST', '/api/ai']]) expect((await hit(m, path, { who: spy })).status, path).toBe(403);
    expect((await hit('GET', '/api/projects/demo-home', { who: b })).status).toBe(404);
    expect((await hit('GET', '/api/images/demo-home%3Abase', { who: b })).status).toBe(404);
    // 同樣編號的案子，兩家各存各的
    expect((await put(b, { ...p, brief: { ...p.brief, name: '乙家' } }, 0)).status).toBe(200);
    expect((await data(hit('GET', '/api/projects/demo-home', { who: a }))).project.brief.name).toBe(p.brief.name);
  });
  it('邀請、加入、移除', async () => {
    const a = await boss(), b = await signIn('b@x.tw'); await hit('POST', '/api/invites', { who: a, json: { email: 'B@x.tw' } });
    expect((await data(hit('GET', '/api/me', { who: b }))).invites).toEqual([{ id: a.studio, name: '甲' }]);
    const c = await signIn('c@x.tw'); expect((await hit('POST', '/api/join', { who: c, json: { studio: a.studio } })).status).toBe(404);
    expect((await hit('POST', '/api/join', { who: b, json: { studio: a.studio } })).status).toBe(200); b.studio = a.studio;
    expect((await hit('GET', '/api/projects', { who: b })).status).toBe(200);
    // 成員不能邀人、改名、踢負責人
    const info = await data(hit('GET', '/api/studio', { who: b })), id = (e: string) => info.members.find((m: any) => m.email === e).id;
    expect((await hit('POST', '/api/invites', { who: b, json: { email: 'd@x.tw' } })).status).toBe(403);
    expect((await hit('POST', '/api/members/remove', { who: b, json: { user: id('a@x.tw') } })).status).toBe(403);
    expect((await hit('POST', '/api/members/remove', { who: a, json: { user: id('a@x.tw') } })).status).toBe(400);
    expect((await hit('POST', '/api/members/remove', { who: a, json: { user: id('b@x.tw') } })).status).toBe(200);
    expect((await hit('GET', '/api/projects', { who: b })).status).toBe(403);
  });
});

describe('案子儲存', () => {
  it('兩個人同時存，只有一個成功，另一個會知道', async () => {
    const a = await boss(), p = sampleProject(); await put(a, p, 0);
    const r = await Promise.all([1, 2, 3, 4].map(n => put(a, { ...p, brief: { ...p.brief, name: `第${n}人` } }, 1)));
    expect(r.map(x => x.status).sort()).toEqual([200, 409, 409, 409]);
    expect((await data(hit('GET', '/api/projects/demo-home', { who: a }))).rev).toBe(2);
    expect((await put(a, p, 0)).status).toBe(409);
  });
  it('別人改過就不能直接刪；刪掉會連圖片和分享一起清', async () => {
    const a = await boss(), p = sampleProject(); await put(a, p, 0); await put(a, p, 1);
    await hit('PUT', '/api/images/demo-home%3Abase', { who: a, body: new Uint8Array([1, 2]), headers: { 'content-type': 'image/png' } });
    const s = await data(hit('POST', '/api/projects/demo-home/shares', { who: a, json: { no: p.versions[0].no } }));
    expect((await hit('DELETE', '/api/projects/demo-home?rev=1', { who: a })).status).toBe(409);
    expect((await hit('DELETE', '/api/projects/demo-home?rev=2', { who: a })).status).toBe(200);
    expect((await hit('GET', '/api/images/demo-home%3Abase', { who: a })).status).toBe(404);
    expect((await hit('GET', new URL(s.url).pathname)).status).toBe(404);
  });
  it('不完整或太大的內容不收', async () => {
    const a = await boss(), p = sampleProject();
    expect((await put(a, { id: 'demo-home' }, 0)).status).toBe(400); expect((await put(a, { ...p, id: 'other' }, 0)).status).toBe(400);
    expect((await put(a, { ...p, x: 'a'.repeat(1_900_000) }, 0)).status).toBe(413);
    expect((await hit('PUT', '/api/images/demo-home%3Abase', { who: a, body: '<svg/>', headers: { 'content-type': 'image/svg+xml' } })).status).toBe(400);
    expect((await hit('GET', '/api/images/..%2Fdemo-home%3Abase', { who: a })).status).toBe(400);
  });
});

describe('分享連結', () => {
  it('不用登入就能看圖，但看不到地址、需求和備註；停用後失效', async () => {
    const a = await boss(), p = sampleProject(); Object.assign(p.brief, { address: '秘密路一號', needs: '秘密需求', name: '<script>x</script>' }); p.versions[0].layout.items[0].note = '秘密備註'; await put(a, p, 0);
    const s = await data(hit('POST', '/api/projects/demo-home/shares', { who: a, json: { no: p.versions[0].no } })), path = new URL(s.url).pathname;
    const r = await hit('GET', path), html = await r.text();
    expect(r.status).toBe(200); expect(html).toContain('<svg'); expect(html).not.toContain('秘密'); expect(html).not.toContain('<script'); expect(r.headers.get('content-security-policy')).toContain("default-src 'none'");
    const kept = await env.DB.prepare('SELECT json FROM shares').first<{ json: string }>(); expect(kept!.json).not.toContain('秘密');
    await hit('DELETE', `/api/projects/demo-home/shares?id=${s.id}`, { who: a }); expect((await hit('GET', path)).status).toBe(404);
  });
  it('過期就看不到', async () => {
    const a = await boss(), p = sampleProject(); await put(a, p, 0); const s = await data(hit('POST', '/api/projects/demo-home/shares', { who: a, json: { no: p.versions[0].no, days: 7 } }));
    const t = T; T += 8 * 86_400_000; expect((await hit('GET', new URL(s.url).pathname)).status).toBe(404); T = t;
  });
});

describe('AI', () => {
  const q = (who: Who) => { const f = new FormData(); f.set('prompt', '問'); f.append('image', new Blob([new Uint8Array([1])], { type: 'image/png' })); return hit('POST', '/api/ai', { who, body: f }); };
  const used = async () => env.DB.prepare('SELECT calls, input_tokens, output_tokens FROM usage').first();
  it('回傳 JSON 並記帳', async () => {
    const a = await boss(); expect(await data(q(a))).toEqual({ data: { ok: 1 } }); expect(await used()).toEqual({ calls: 1, input_tokens: 100, output_tokens: 20 });
  });
  it('同時送也不會超過上限，用完會擋下', async () => {
    const a = await boss(); await env.DB.prepare("INSERT INTO usage (studio_id, month, calls) VALUES (?, '2027-01', 28)").bind(a.studio).run();
    const r = await Promise.all([q(a), q(a), q(a), q(a)]); expect(r.map(x => x.status).sort()).toEqual([200, 200, 429, 429]); await Promise.all(waits);
  });
  it('失敗會退回次數，花掉的量照記', async () => {
    const a = await boss(); ask = async () => ({ text: '抱歉', stop: 'refusal', input: 9, output: 1 });
    expect((await data(q(a))).error).toContain('不願意'); ask = async () => { throw new Error('斷線'); }; expect((await data(q(a))).error).toBeTruthy();
    expect(await used()).toEqual({ calls: 0, input_tokens: 9, output_tokens: 1 });
  });
  it('從各種寫法裡取出 JSON', () => {
    expect(pickJson('好的\n```json\n{"a":1}\n```')).toEqual({ a: 1 }); expect(pickJson('結果 {"a":{"b":2}} 完')).toEqual({ a: { b: 2 } }); expect(pickJson('沒有')).toBeUndefined();
  });
});
it('沒預期的錯誤不會把內情吐出去', async () => {
  const r = await worker.fetch(new Request(`${O}/api/me`, { headers: { cookie: `__Host-sid=${'a'.repeat(43)}` } }) as never, { ...env, AUTH_SECRET: '' }, ctx); expect(r.status).toBe(500); expect(await r.text()).toContain('還沒設定好');
});
