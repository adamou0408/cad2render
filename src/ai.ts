import type { Brief, Constraint, ConstraintType, Gift, Item, Layout, Op, Project } from './core/types';
import { runChecks } from './core/checks';
import { round, today, uid } from './core/geometry';

const J = JSON.stringify;
const slim = (l: Layout) => ({
  items: l.items.map(i => ({ id: i.id, name: i.name, model: i.model, x: round(i.x), y: round(i.y), w: round(i.w), d: round(i.d), z: i.z, top: i.top, back: i.back, ...(i.under ? { under: i.under } : {}) })),
  doors: l.doors.map(d => ({ id: d.id, name: d.name, x: d.x, y: d.y, w: d.w, d: d.d, swing: d.swing, hinge: d.hinge, type: d.type })),
});

export interface Proposal {
  reply: string;
  options: { title: string; ops: Op[] }[];
  remember: { type: ConstraintType; subject: string; quote: string; targets: string[] }[];
  specs: string[];
}

export function chatPrompt(p: Project, history: { me: string; ai: string }[], ask: string): string {
  const checks = runChecks(p, p.draft).filter(c => c.status === 'fail' || c.status === 'warn').map(c => `${c.title}：${c.detail}`);
  return `你在幫屋主調整室內平面配置。單位公分；x 往東、y 往南，(x,y) 是矩形西北角；w 沿 x、d 沿 y；z 是底部高、top 是頂部高；back 是靠背、床頭或櫃背朝哪一側（n/e/s/w）。

規則：
- 只改屋主指定的東西，其他物件一律不動。不要順手加東西。
- 「不可動」與「不要」的限制不能違反；會牴觸時不要改，在 reply 說明是哪一條。
- 「之後再說」清單裡的東西不要主動放回圖上。
- 屋主說醜或不好看：給 2 到 3 個不同做法放在 options，讓他用圖比較。
- 屋主問會不會太亂、太小、放不放得下：options 放「現況」（ops 空陣列）和一個替代做法，reply 先給明確結論與數字。
- 其他修改只給一個 option。只是問問題就給空的 options。
- 尺寸常識：走道淨寬 90（底線 80）、床側 60、床尾 50、衣櫃深 58 以上、餐椅拉開後 60、開門掃到的範圍不能有東西。
- 涉及法規（變更用途、申請、免申請期限）時，不替他下合法或違法的結論，說明風險並建議問主管機關或管委會。
- 屋主說「先不要」：移除那個東西，並在 remember 加一條 type 為 later。說「不能動」用 locked、「一定要」用 must、「不要」用 ban。說「幫我記下」的規格放 specs。quote 用他的原話。
- reply 用繁體中文、口語、三句以內。

案子：${J({ needs: p.brief.needs, style: p.brief.style, usage: p.brief.usage })}
房間：${J(p.rooms.map(r => ({ id: r.id, name: r.name, kind: r.kind, rects: r.rects })))}
牆柱：${J([...p.shell.walls.map(({ x, y, w, d }) => [x, y, w, d]), ...p.shell.columns.map(({ x, y, w, d }) => [x, y, w, d])])}
窗：${J(p.shell.windows.map(w => ({ x: w.x, y: w.y, w: w.w, d: w.d, sill: w.sill })))}
樓高：${p.shell.height}
限制：${J(p.constraints.filter(c => c.active).map(c => ({ type: c.type, subject: c.subject, quote: c.quote, targets: c.targets })))}
已定案規格：${J(p.specs)}
目前配置：${J(slim(p.draft))}
目前的檢查結果：${J(checks)}
前面的對話：${J(history.slice(-6))}

屋主說：${J(ask)}

只回 JSON：
{"reply":"","options":[{"title":"","ops":[]}],"remember":[{"type":"locked|must|ban|later","subject":"","quote":"","targets":["物件 id"]}],"specs":[""]}
ops 可用：{"op":"move","id","x","y"}、{"op":"resize","id","w","d","top"}、{"op":"rotate","id"}、{"op":"rename","id","name"}、{"op":"remove","id"}、{"op":"door","id","swing","hinge","x","y"}、{"op":"add","item":{"id","name","kind":"furniture|cabinet|fixture","model":"box|sofa|bed|loft|table|desk|chair|round|tv|wardrobe|cabinet|bookcase|counter|upper|fridge|rug|plant","x","y","w","d","z","top","back"}}。座標要自己算好，不能重疊、不能出房間。`;
}

const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown, n = 400) => String(v ?? '').slice(0, n);
const TYPES: ConstraintType[] = ['locked', 'must', 'ban', 'later'];
const KINDS = ['furniture', 'cabinet', 'fixture'];
const MODELS = ['box', 'sofa', 'bed', 'loft', 'table', 'desk', 'chair', 'round', 'tv', 'wardrobe', 'cabinet', 'bookcase', 'counter', 'upper', 'hood', 'fridge', 'toilet', 'basin', 'shower', 'washer', 'ac', 'rug', 'steps', 'plant'];
const SIDES = ['n', 'e', 's', 'w'];

/** 模型回覆不可信：欄位逐一檢查，不認得的動作丟掉 */
export function readProposal(v: unknown): Proposal {
  const o = (v ?? {}) as Record<string, unknown>;
  const ops = (l: unknown) => arr<Record<string, unknown>>(l).flatMap((x): Op[] => {
    if (!x || typeof x !== 'object') return [];
    if (x.op === 'add') {
      const i = x.item as Partial<Item> | undefined;
      if (!i?.name) return [];
      return [{ op: 'add', item: { id: str(i.id, 30) || uid('i'), name: str(i.name, 40), kind: KINDS.includes(i.kind!) ? i.kind! : 'furniture', model: MODELS.includes(i.model!) ? i.model! : 'box', x: Number(i.x), y: Number(i.y), w: Number(i.w), d: Number(i.d), z: Number(i.z ?? 0), top: Number(i.top ?? 75), ...(SIDES.includes(i.back!) ? { back: i.back } : {}) } }];
    }
    if (typeof x.id !== 'string' || !['move', 'resize', 'rotate', 'rename', 'remove', 'door'].includes(String(x.op))) return [];
    if (x.op === 'door' && ((x.swing && !SIDES.includes(String(x.swing))) || (x.hinge && !['start', 'end'].includes(String(x.hinge))))) return [];
    return [x as unknown as Op];
  });
  return {
    reply: str(o.reply, 900),
    options: arr<Record<string, unknown>>(o.options).slice(0, 3).map((x, k) => ({ title: str(x?.title, 40) || `做法 ${k + 1}`, ops: ops(x?.ops) })),
    remember: arr<Record<string, unknown>>(o.remember).slice(0, 6).filter(x => TYPES.includes(x?.type as ConstraintType) && x.subject).map(x => ({ type: x.type as ConstraintType, subject: str(x.subject, 120), quote: str(x.quote, 200), targets: arr<unknown>(x.targets).map(String) })),
    specs: arr<unknown>(o.specs).map(s => str(s, 160)).filter(Boolean).slice(0, 6),
  };
}

export const toConstraint = (r: Proposal['remember'][number]): Constraint => ({ id: uid('c'), date: today(), active: true, ...r });

export const briefPrompt = `附圖是建案合約、贈品清單、平面圖說或需求筆記。只抄圖上看得到的內容，看不清楚就留空，不要猜。只回 JSON：
{"brief":{"name":"","address":"","deedPing":0,"indoorPing":0,"usage":"","orientation":"","needs":""},"height":0,"gifts":[{"name":"","detail":"","due":""}],"unsure":["看不清楚的地方"]}
usage 是登記用途，height 是樓高（公分），deedPing 是權狀坪數，indoorPing 是室內坪數。`;

export interface BriefRead { brief: Partial<Brief>; height: number; gifts: Gift[]; unsure: string[] }
export function readBrief(v: unknown): BriefRead {
  const o = (v ?? {}) as Record<string, unknown>, b = (o.brief ?? {}) as Record<string, unknown>, out: Partial<Brief> = {};
  for (const k of ['name', 'address', 'usage', 'orientation', 'needs'] as const) if (b[k]) out[k] = str(b[k]);
  for (const k of ['deedPing', 'indoorPing'] as const) if (Number(b[k]) > 0) out[k] = Number(b[k]);
  return { brief: out, height: Number(o.height) > 200 && Number(o.height) < 700 ? Number(o.height) : 0, gifts: arr<Record<string, unknown>>(o.gifts).filter(g => g?.name).slice(0, 40).map(g => ({ id: uid('g'), name: str(g.name, 60), detail: str(g.detail, 200), due: str(g.due, 60), confirmed: 'unknown' })), unsure: arr<unknown>(o.unsure).map(s => str(s, 160)) };
}

export const auditPrompt = (space: string, expected: string) => `附圖兩張：第一張是 3D 模型截圖（正確配置），第二張是生圖工具畫的「${space}」效果圖。逐項比對第二張有沒有照配置畫：格局、門窗位置、家具種類、數量、靠哪面牆、床型、櫃體高度與開放格、多出來或少掉的東西。尺寸以平面圖為準，不要從效果圖量尺寸。光線、材質細節、裝飾小物不算錯。看不出來的不要當成錯。
應有的配置：
${expected}
只回 JSON：{"ok":true,"issues":["每一點寫成可以直接照著改的一句話，例如：左邊的雙人床改成上層架高床，床下是書桌"],"note":"一句話結論"}`;

export const pricePrompt = (name: string, unit: string) => `查台灣目前「${name}」的裝修行情，單位是每${unit}（新台幣）。用最近一兩年的來源。只回 JSON：{"low":0,"high":0,"source":"來源名稱與年份","url":"https://…","found":true}。查不到可靠來源就 found 給 false，不要用記憶填數字。`;
