import Anthropic from '@anthropic-ai/sdk';
import { body, Fail } from './http';

/** 每月可以問幾次。暫定的數字，定價確定後再改 */
export const AI_LIMIT: Record<string, number> = { trial: 30, studio: 300, team: 1000 };
export const limitOf = (plan: string) => AI_LIMIT[plan] ?? AI_LIMIT.trial;
/** 用台灣時間算月份 */
export const monthOf = (now: number) => new Date(now + 8 * 3_600_000).toISOString().slice(0, 7);

export type Ask = (a: { prompt: string; images: { type: 'image/jpeg' | 'image/png' | 'image/webp'; data: string }[]; search: boolean }) => Promise<{ text: string; stop: string | null; input: number; output: number }>;

export const claude = (env: Env): Ask => async a => {
  const c = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 2 });
  let messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: 'user', content: [...a.images.map(i => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: i.type, data: i.data } })), { type: 'text' as const, text: a.prompt }] }];
  let input = 0, output = 0;
  for (let turn = 0; ; turn++) {
    const m = await c.beta.messages.stream({
      model: 'claude-opus-5-6', max_tokens: 32_000, thinking: { type: 'adaptive' }, output_config: { effort: 'medium' },
      betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', messages,
      ...(a.search ? { tools: [{ type: 'web_search_20260318' as const, name: 'web_search' as const, max_uses: 5 }] } : {}),
    }).finalMessage();
    input += m.usage.input_tokens + (m.usage.cache_read_input_tokens ?? 0) + (m.usage.cache_creation_input_tokens ?? 0); output += m.usage.output_tokens;
    // 搜尋做到一半會先停，接著送回去讓它做完
    if (m.stop_reason === 'pause_turn' && turn < 3) { messages = [...messages, { role: 'assistant', content: m.content }]; continue; }
    return { text: m.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join(''), stop: m.stop_reason, input, output };
  }
};

/** 從回覆裡取出 JSON；前後有說明文字或程式碼框也接受 */
export function pickJson(t: string): unknown {
  const tries = [t.trim(), /```(?:json)?\s*([\s\S]*?)```/.exec(t)?.[1] ?? '', t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)];
  for (const s of tries) { try { const v: unknown = JSON.parse(s); if (v && typeof v === 'object') return v; } catch { /* 試下一種 */ } }
  return undefined;
}

export async function runAi(req: Request, env: Env, ctx: ExecutionContext, studio: { id: string; plan: string }, now: number, ask: Ask) {
  const raw = await body(req, 20_000_000);
  let f: FormData; try { f = await new Response(raw, { headers: { 'content-type': req.headers.get('content-type') ?? '' } }).formData(); } catch { throw new Fail(400, 'bad_input', '送出的內容讀不懂'); }
  const prompt = String(f.get('prompt') ?? ''), files = f.getAll('image').filter((x): x is File => typeof x !== 'string');
  if (!prompt || prompt.length > 120_000 || files.length > 8) throw new Fail(400, 'bad_input', '送出的內容太長或圖太多');
  const images = await Promise.all(files.map(async x => { const type = x.type; if (type !== 'image/jpeg' && type !== 'image/png' && type !== 'image/webp') throw new Fail(400, 'bad_image', '只能用 JPG、PNG 或 WebP 圖片'); return { type, data: Buffer.from(await x.arrayBuffer()).toString('base64') } as const; }));

  const month = monthOf(now), max = limitOf(studio.plan);
  // 先占名額再問；同時送出也不會超過上限
  const got = await env.DB.prepare('INSERT INTO usage (studio_id, month, calls) VALUES (?1, ?2, 1) ON CONFLICT(studio_id, month) DO UPDATE SET calls = calls + 1 WHERE calls < ?3 RETURNING calls').bind(studio.id, month, max).first();
  if (!got) throw new Fail(429, 'quota', `這個月的 ${max} 次 AI 用量用完了，下個月會重新計算`);
  const book = (back: number, i = 0, o = 0) => env.DB.prepare('UPDATE usage SET calls = calls - ?3, input_tokens = input_tokens + ?4, output_tokens = output_tokens + ?5 WHERE studio_id = ?1 AND month = ?2').bind(studio.id, month, back, i, o).run();

  const work = (async () => {
    try {
      const r = await ask({ prompt, images, search: f.get('search') === '1' }), data = r.stop === 'end_turn' ? pickJson(r.text) : undefined;
      // 沒有拿到可用的結果就退回次數，但實際花掉的量照記
      await book(data === undefined ? 1 : 0, r.input, r.output);
      if (data !== undefined) return { data };
      return { error: r.stop === 'refusal' ? 'AI 不願意處理這個內容' : r.stop === 'max_tokens' ? '內容太多，AI 沒寫完。一次少問一點再試' : 'AI 這次沒有回覆成功，請再試一次' };
    } catch (e) {
      await book(1);
      console.error(JSON.stringify({ at: 'ai', status: e instanceof Anthropic.APIError ? e.status : 0, name: (e as Error).name }));
      return { error: e instanceof Anthropic.RateLimitError ? 'AI 現在太忙，過一陣子再試' : 'AI 這次沒有回覆成功，請再試一次' };
    }
  })();
  ctx.waitUntil(work);
  // 讀圖要一兩分鐘，期間送空白讓連線不會被切斷；JSON 前面的空白不影響解析
  const enc = new TextEncoder(); let timer: ReturnType<typeof setInterval>;
  return new Response(new ReadableStream({
    start(c) { c.enqueue(enc.encode(' ')); timer = setInterval(() => { try { c.enqueue(enc.encode(' ')); } catch { clearInterval(timer); } }, 10_000); void work.then(v => { clearInterval(timer); try { c.enqueue(enc.encode(JSON.stringify(v))); c.close(); } catch { /* 對方已經離開 */ } }); },
    cancel() { clearInterval(timer); },
  }), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
