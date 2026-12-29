import type { Check, CheckStatus, Constraint, Door, Item, Layout, Project, Rect, Room, Side } from './types';
import { overlap, area, bottom, clearance, coverage, doorWidth, faceSize, facing, isHorizontal, opposite, right, roomOf, round, sweep, zOverlap } from './geometry';

type Ctx = Pick<Project, 'shell' | 'rooms' | 'constraints' | 'manual' | 'robot' | 'mep'>;

const tallEnough = (i: Item) => i.model !== 'rug' && !i.under && i.z < 90 && i.top > 5;
const isBed = (i: Item) => i.model === 'bed' || i.model === 'loft';

/** 可行走空間的障礙：牆、到頂櫃與大型家具；椅子可推開，不算 */
const blockers = (layout: Layout, except: string[]) =>
  layout.items.filter(i => tallEnough(i) && i.model !== 'chair' && !except.includes(i.id));

export function runChecks(p: Ctx, layout: Layout): Check[] {
  const out: Check[] = [];
  const add = (id: string, group: string, title: string, status: CheckStatus, detail: string, targets: string[] = []) =>
    out.push({ id, group, title, status, detail, targets });
  const manual = (id: string, group: string, title: string, detail: string) => {
    const v = p.manual[id];
    add(id, group, title, v === 'ok' ? 'pass' : v === 'ng' ? 'warn' : 'manual', v ? `${detail}（已人工確認：${v === 'ok' ? '沒問題' : '有問題，列入代價'}）` : detail);
  };
  const { shell, rooms } = p;
  const walls: Rect[] = [...shell.walls, ...shell.columns, ...shell.shafts];
  const items = layout.items;
  const inRoom = (r: Room) => items.filter(i => roomOf(i, rooms)?.id === r.id);
  const roomRects = rooms.flatMap(r => r.rects);

  // ── 基本幾何 ──
  const clashes: string[] = [], clashIds = new Set<string>();
  for (let a = 0; a < items.length; a++) for (let b = a + 1; b < items.length; b++) {
    const i = items[a], j = items[b];
    if (i.model === 'rug' || j.model === 'rug' || i.under === j.id || j.under === i.id) continue;
    if (!zOverlap(i, j)) continue;
    const o = overlap(i, j);
    if (o && Math.min(o.w, o.d) > 0.5) { clashes.push(`${i.name}與${j.name}重疊 ${round(o.w)}×${round(o.d)}`); clashIds.add(i.id).add(j.id); }
  }
  add('overlap', '基本', '家具與櫃體不重疊', clashes.length ? 'fail' : 'pass', clashes.join('；') || `${items.length} 件都沒有重疊`, [...clashIds]);

  const outside = rooms.length ? items.filter(i => coverage(i, roomRects) < 0.985) : [];
  add('inside', '基本', '物件都在房間內、沒有穿牆', outside.length ? 'fail' : 'pass',
    outside.map(i => `${i.name}有 ${Math.round((1 - coverage(i, roomRects)) * 100)}% 超出房間`).join('；') || '全部在房間範圍內', outside.map(i => i.id));

  const wrongDeck = items.filter(i => roomOf(i, rooms)?.kind === 'acdeck' && i.model !== 'ac');
  if (rooms.some(r => r.kind === 'acdeck'))
    add('acdeck', '基本', '冷氣平台只放室外機', wrongDeck.length ? 'fail' : 'pass', wrongDeck.map(i => i.name).join('、') || '沒有其他物件', wrongDeck.map(i => i.id));

  // ── 臥室 ──
  for (const room of rooms.filter(r => r.kind === 'bedroom')) {
    const wins = shell.windows.filter(w => room.rects.some(r => overlap(grow(w, 3), r)));
    add(`win-${room.id}`, '臥室', `${room.name}有外窗`, wins.length ? 'pass' : 'fail', wins.length ? `窗寬 ${Math.max(...wins.map(w => Math.max(w.w, w.d)))}` : '這間沒有外窗');

    for (const bed of inRoom(room).filter(isBed)) {
      const solid = [...walls, ...blockers(layout, [bed.id])];
      if (bed.model === 'bed' && bed.back) {
        const sides: Side[] = bed.back === 'n' || bed.back === 's' ? ['w', 'e'] : ['n', 's'];
        // 床頭那一段常有書桌或床頭櫃，只量床尾側的六成長度
        const lower = lowerPart(bed, 0.6);
        const gaps = sides.map(s => clearance(lower, s, solid));
        const best = Math.max(...gaps);
        add(`side-${bed.id}`, '臥室', `${room.name}床側走道 ≥ 60`, best >= 60 ? 'pass' : 'fail', `較寬一側 ${round(best)}`, [bed.id]);
        const foot = clearance(bed, opposite[bed.back], solid);
        add(`foot-${bed.id}`, '臥室', `${room.name}床尾 ≥ 50`, foot >= 50 ? 'pass' : 'fail', `床尾到牆或櫃 ${round(foot)}`, [bed.id]);
      }
      const door = layout.doors.find(d => d.room === room.id);
      if (door) {
        const facingDoor = overlap(sweep(door, inward(door, room), 400), bed) ? clearance(door, inward(door, room), [bed]) : Infinity;
        const dirAll = clearance(door, inward(door, room), [bed]);
        const hit = Math.min(facingDoor, dirAll) < 1000;
        add(`doorbed-${bed.id}`, '臥室', `${room.name}床不正對門`, hit ? 'warn' : 'pass', hit ? `開門直視就是床，距離 ${round(dirAll)}` : '開門看出去不是床', [bed.id, door.id]);
      }
      for (const w of wins) {
        const o = overlap(grow(w, 12), bed);
        if (!o) continue;
        const wide = round(Math.max(o.w, o.d), 0), blocks = bed.top - w.sill;
        if (blocks > 0) add(`bedwin-${bed.id}`, '臥室', `${room.name}床不擋窗`, 'warn', `${bed.name}頂高 ${bed.top}，高過窗台 ${w.sill}，遮住窗寬約 ${wide}`, [bed.id]);
        else add(`bedwin-${bed.id}`, '臥室', `${room.name}床不擋窗`, 'pass', `床頂 ${bed.top} 低於窗台 ${w.sill}`, [bed.id]);
      }
    }
  }

  // ── 走道 ──
  for (const hall of rooms.filter(r => r.kind === 'hall')) {
    const legs = hallLegs(hall.rects), r = legs[0].r, hz = legs[0].hz;
    const inside: Item[] = [];
    let min = Infinity;
    for (const leg of legs) {
      let net = leg.width;
      for (const i of blockers(layout, [])) { const o = overlap(i, leg.r); if (o) { inside.push(i); net = Math.min(net, leg.width - (leg.hz ? o.d : o.w)); } }
      min = Math.min(min, net);
    }
    add(`hall-${hall.id}`, '走道', `${hall.name}淨寬 ≥ 90（底線 80）`, min >= 90 ? 'pass' : min >= 80 ? 'warn' : 'fail', `${legs.length > 1 ? `${legs.length} 段裡最窄 ` : '淨寬 '}${round(min)}`, [...new Set(inside.map(i => i.id))]);
    // 入口：走道兩端往外 60 公分內，被櫃體或牆縮窄多少
    const ends: Rect[] = hz ? [{ x: r.x - 60, y: r.y, w: 60, d: r.d }, { x: right(r), y: r.y, w: 60, d: r.d }] : [{ x: r.x, y: r.y - 60, w: r.w, d: 60 }, { x: r.x, y: bottom(r), w: r.w, d: 60 }];
    const open = ends.filter(e => coverage(e, roomRects) > 0.95);
    let mouth = Math.min(r.w, r.d);
    for (const e of open) for (const i of blockers(layout, [])) { const o = overlap(i, e); if (o) mouth = Math.min(mouth, Math.min(r.w, r.d) - (hz ? o.d : o.w)); }
    if (open.length) add(`mouth-${hall.id}`, '走道', `${hall.name}入口不比走道窄`, mouth >= min - 0.5 ? 'pass' : 'fail', `入口 ${round(mouth)}，走道 ${round(min)}`);

    const beds = items.filter(i => i.model === 'bed' && Math.min(i.w, i.d) >= 140);
    for (const bed of beds) {
      const room = roomOf(bed, rooms), door = layout.doors.find(d => d.room === room?.id);
      if (!door) continue;
      const a = min, b = doorWidth(door), thick = 25;
      const turn = (a ** (2 / 3) + b ** (2 / 3)) ** 1.5 - 2 * thick;
      const need = Math.min(bed.w, bed.d);
      const straight = isHorizontal(door) !== hz;
      add(`carry-${bed.id}`, '臥室', '雙人床墊搬得進房', straight || turn >= need ? 'pass' : 'warn',
        straight ? `走道 ${round(a)} 直通 ${b} 的門，不用轉彎` : `立起來轉彎可過 ${Math.round(turn)}，床墊短邊 ${need}（估算，厚 25）`, [bed.id]);
    }
  }

  // ── 門 ──
  for (const d of layout.doors) {
    const room = rooms.find(r => r.id === d.room), w = doorWidth(d);
    const min = room?.kind === 'bedroom' ? 80 : room?.kind === 'bath' ? 70 : 0;
    if (min) add(`dw-${d.id}`, '門', `${d.name}寬 ≥ ${min}`, w >= min ? 'pass' : 'fail', `寬 ${w}`, [d.id]);
    if (room) {
      const zone = sweep(d, inward(d, room), 80);
      const hit = items.filter(i => i.model !== 'rug' && !i.under && i.z < 200 && overlap(zone, i) && minDim(overlap(zone, i)!) > 0.5);
      add(`sweep-${d.id}`, '門', `${d.name}開門範圍無家具`, hit.length ? 'fail' : 'pass', hit.map(i => i.name).join('、') || `門內 ${Math.round(Math.min(w, 80))} 公分淨空`, [d.id, ...hit.map(i => i.id)]);
    }
    if (d.entrance) add(`out-${d.id}`, '門', '大門外開', room && d.swing !== inward(d, room) ? 'pass' : 'fail', '', [d.id]);
    else if (room && rooms.some(h => h.kind === 'hall')) {
      const hall = rooms.find(h => h.kind === 'hall')!;
      if (d.type === 'swing' && hall.rects.some(r => overlap(grow(d, 3), r)))
        add(`inw-${d.id}`, '門', `${d.name}往房內開`, d.swing === inward(d, room) ? 'pass' : 'fail', d.swing === inward(d, room) ? '不佔走道' : '門片掃進走道', [d.id]);
    }
  }
  for (let a = 0; a < layout.doors.length; a++) for (let b = a + 1; b < layout.doors.length; b++) {
    const i = layout.doors[a], j = layout.doors[b];
    if (isHorizontal(i) !== isHorizontal(j)) continue;
    const hz = isHorizontal(i);
    const across = hz ? Math.abs(i.y - j.y) : Math.abs(i.x - j.x);
    if (across < 40 || across > 160) continue;
    const mid = hz ? Math.abs(i.x + i.w / 2 - j.x - j.w / 2) : Math.abs(i.y + i.d / 2 - j.y - j.d / 2);
    if (mid > 200) continue;
    add(`face-${i.id}-${j.id}`, '門', `${i.name}與${j.name}錯開 ≥ 30`, mid >= 30 ? 'pass' : 'fail', `中心錯開 ${round(mid)}`, [i.id, j.id]);
  }

  // ── 客廳 ──
  const tv = items.find(i => i.model === 'tv'), sofa = items.find(i => i.model === 'sofa');
  if (tv && sofa && sofa.back) {
    const inch = Number(/(\d+)\s*吋/.exec(tv.name)?.[1] ?? Math.round(Math.max(tv.w, tv.d) / 2.2));
    const need = inch >= 65 ? 260 : 220;
    const f = facing(sofa)!;
    // 眼睛位置取沙發背往前 30
    const eye = f === 'e' ? tv.x - (sofa.x + 30) : f === 'w' ? right(sofa) - 30 - right(tv) : f === 's' ? tv.y - (sofa.y + 30) : bottom(sofa) - 30 - bottom(tv);
    const front = clearance(sofa, f, [...items.filter(i => i.id !== sofa.id && i.kind !== 'cabinet' && i.model !== 'rug' && i.model !== 'round' && i.z < 120), ...walls]);
    add('tv', '客廳', `${inch} 吋電視視距 ≥ ${need}`, eye >= need ? 'pass' : 'warn', `坐著的眼睛到螢幕約 ${round(eye)}（沙發背往前 30 起算）；沙發前緣到電視側 ${round(front)}`, [tv.id, sofa.id]);
    const sides: Side[] = f === 'e' || f === 'w' ? ['n', 's', sofa.back] : ['w', 'e', sofa.back];
    const gap = Math.max(...sides.map(s => clearance(sofa, s, [...walls, ...blockers(layout, [sofa.id])])));
    add('sofa', '客廳', '沙發旁有 60 以上走道', gap >= 60 ? 'pass' : 'warn', `最寬一側 ${gap >= 1000 ? '無阻擋' : round(gap)}`, [sofa.id]);
  }

  // ── 餐廳、廚房 ──
  const table = items.find(i => i.model === 'table');
  if (table) {
    const near = items.filter(i => i.model === 'chair' && i.back && overlap(grow(i, 40), table));
    for (const c of near) {
      const solid = [...walls, ...blockers(layout, [table.id])];
      const g = clearance(c, c.back!, solid);
      if (g < 200) add(`chair-${c.id}`, '餐廳', `餐椅後方 ≥ 120 較舒適（${sideName[c.back!]}側）`, g >= 120 ? 'pass' : g >= 60 ? 'warn' : 'fail', `椅背到牆或櫃 ${round(g)}`, [c.id]);
    }
  }
  for (const c of items.filter(i => i.model === 'counter' && i.back)) {
    const g = clearance(c, facing(c)!, [...walls, ...blockers(layout, [c.id])]);
    add(`kitchen-${c.id}`, '廚房', '廚具前方通道 ≥ 90', g >= 90 ? 'pass' : 'fail', `前方 ${round(g)}`, [c.id]);
  }

  // ── 櫃體 ──
  for (const i of items.filter(x => x.kind === 'cabinet' && x.back)) {
    const { depth } = faceSize(i);
    if (i.model === 'wardrobe') add(`dep-${i.id}`, '櫃體', `${roomOf(i, rooms)?.name ?? ''}${i.name.replace('主臥', '')}深 55–60`, depth >= 55 ? 'pass' : 'warn', depth >= 55 ? `深 ${depth}` : `深 ${depth}，衣架會斜放`, [i.id]);
    for (const d of layout.doors) {
      const gap = edgeGap(i, d);
      if (gap !== null && gap < 40) add(`gap-${i.id}-${d.id}`, '櫃體', `${i.name}距${d.name}框 ≥ 5`, gap >= 4.9 ? 'pass' : gap > 0 ? 'warn' : 'fail', `距離 ${round(gap)}`, [i.id, d.id]);
    }
  }
  for (const s of layout.sections) {
    const cab = items.find(i => i.id === s.cabinet);
    if (!cab) { add(`orphan-${s.id}`, '櫃體', '分格有對應櫃體', 'fail', `「${s.use}」的櫃體已不存在`); continue; }
    const inner = faceSize(cab).depth - 2;
    if (s.device === 'robot') {
      const clear = s.z1 - s.z0;
      if (!p.robot) add(`robot-${s.id}`, '櫃體', '掃地機器人放得進去', 'manual', `這格內深 ${inner}、淨高 ${clear}；先確認型號，集塵座要 ≤ ${inner} 深、≤ ${clear - 3} 高`, [cab.id]);
      else {
        const ok = p.robot.d <= inner && p.robot.h + 3 <= clear;
        add(`robot-${s.id}`, '櫃體', '掃地機器人放得進去', ok ? 'pass' : 'fail', `集塵座 ${p.robot.d} 深 × ${p.robot.h} 高；這格內深 ${inner}、淨高 ${clear}`, [cab.id]);
      }
      add(`robotbase-${s.id}`, '櫃體', '掃地機格不做底板與踢腳板', s.noBase && s.z0 === 0 ? 'pass' : 'fail', s.noBase ? '已標示' : '要改成無底板', [cab.id]);
      add(`robotout-${s.id}`, '電', '掃地機插座 FL+20', s.outlet === 20 ? 'pass' : 'warn', s.outlet ? `目前 FL+${s.outlet}` : '還沒標插座', [cab.id]);
    }
    if (s.device === 'vacuum') {
      const h = s.z1 - s.z0;
      add(`vac-${s.id}`, '櫃體', '直立吸塵器高度夠', h >= 140 ? 'pass' : h >= 125 ? 'warn' : 'fail', h >= 140 ? `淨高 ${h}` : `淨高 ${h}：建議 140，整面櫃方案採 125，選機型時要核對高度`, [cab.id]);
      add(`vacout-${s.id}`, '電', '吸塵器插座 FL+100', s.outlet === 100 ? 'pass' : 'warn', s.outlet ? `目前 FL+${s.outlet}` : '還沒標插座', [cab.id]);
    }
    if (s.outlet !== undefined && (s.outlet < s.z0 || s.outlet > s.z1)) add(`outpos-${s.id}`, '電', '插座落在格子內', 'fail', `${s.use}：FL+${s.outlet} 不在 ${s.z0}–${s.z1}`, [cab.id]);
  }
  if (layout.sections.some(s => s.led)) manual('led', '電', 'LED 燈條的變壓器位置', '立面圖要標出變壓器放哪一格');

  // ── 消防 ──
  const heads = [...shell.sprinklers, ...(p.mep ?? []).filter(m => m.kind === 'sprinkler')];
  if (heads.length) {
    const bad = items.filter(i => i.top > shell.height - 45 && heads.some(s => overlap(grow(i, 60), { x: s.x - 0.5, y: s.y - 0.5, w: 1, d: 1 })));
    add('sprinkler', '消防', '灑水頭下 45、側 60 內無櫃體', bad.length ? 'fail' : 'pass', bad.map(i => heads.some(s => overlap(i, { x: s.x - 0.5, y: s.y - 0.5, w: 1, d: 1 })) ? `${i.name}直接蓋住灑水頭，灑水頭的正下方要留空` : `${i.name}離灑水頭不到 60`).join('；') || `${heads.length} 個灑水頭都淨空`, bad.map(i => i.id));
  } else add('sprinkler', '消防', '灑水頭下 45、側 60 內無櫃體', 'manual', '還沒登錄灑水頭位置，到頂櫃都要核對');

  // ── 建商機電點位 ──
  if (p.mep?.length) {
    const hid = p.mep.filter(m => m.kind === 'outlet' || m.kind === 'switch' || m.kind === 'tel' || m.kind === 'tv' || m.kind === 'panel').flatMap(m => {
      const i = items.find(q => q.model !== 'rug' && q.model !== 'chair' && q.z < 60 && q.top > 60 && q.model !== 'fridge' && q.model !== 'counter' && q.model !== 'washer' && q.model !== 'desk' && overlap(grow(q, 4), { x: m.x - 6, y: m.y - 6, w: 12, d: 12 }));
      return i ? [{ i, m }] : [];
    });
    if (hid.length) {
      const by = new Map<string, string[]>(); hid.forEach(h => by.set(h.i.name, [...(by.get(h.i.name) ?? []), h.m.label]));
      const v = p.manual['mep-hidden'];
      add('mep-hidden', '電', '插座與開關沒有被擋住', v === 'ok' ? 'pass' : v === 'ng' ? 'warn' : 'manual', [...by].map(([k, l]) => `${k}後面有${[...new Set(l)].join('、')}`).join('；') + '。要移位，或在櫃體背板開孔', [...new Set(hid.map(h => h.i.id))]);
    } else add('mep-hidden', '電', '插座與開關沒有被擋住', 'pass', '都露在外面');
    for (const t of items.filter(i => i.model === 'tv')) {
      const near = p.mep.filter(m => m.kind === 'tv').map(m => Math.hypot(m.x - t.x - t.w / 2, m.y - t.y - t.d / 2)).sort((a, b) => a - b)[0];
      if (near !== undefined) add(`tvline-${t.id}`, '電', '電視旁有電視出線口', near < 120 ? 'pass' : 'warn', near < 120 ? '出線口就在旁邊' : `最近的電視出線口在 ${round(near, 0)} 公分外，要另外拉線`, [t.id]);
    }
  }

  // ── 動線（需人判斷） ──
  if (rooms.length) {
    manual('laundry', '動線', '洗衣動線不穿過臥室', '從衛浴與臥室走到洗衣機，中間不經過別人的房間');
    manual('visitor', '動線', '訪客動線不穿過臥室', '從大門到客廳、客用衛浴');
    if (rooms.filter(r => r.kind === 'bath').length > 1) manual('bathuse', '動線', '兩套衛浴分配使用者', '決定誰用哪一間');
    manual('fume', '廚房', '油煙不進臥室與工作區', '開放廚房要確認排風路徑');
    if (shell.height > 320) add('section', '剖面', `樓高 ${shell.height}，要有剖面圖`, 'pass', '「圖面」裡已附剖面');
  }

  // ── 限制 ──
  for (const c of p.constraints.filter(c => c.active && c.type === 'ban')) {
    const hit = bannedItems(c, items, rooms);
    if (hit.length) add(`ban-${c.id}`, '限制', `違反：${c.subject}`, 'fail', `${hit.map(i => i.name).join('、')}（原話：${c.quote}）`, hit.map(i => i.id));
    else if (!banTerms(c.subject).some(knownThing)) manual(`banq-${c.id}`, '限制', `不要：${c.subject}`, '這條沒辦法自動檢查，要自己看圖確認');
  }
  return out;
}

const sideName: Record<Side, string> = { n: '北', e: '東', s: '南', w: '西' };
const minDim = (r: Rect) => Math.min(r.w, r.d);
const grow = (r: Rect, m: number): Rect => ({ x: r.x - m, y: r.y - m, w: r.w + 2 * m, d: r.d + 2 * m });

function lowerPart(bed: Item, k: number): Rect {
  switch (bed.back) {
    case 'n': return { x: bed.x, y: bed.y + bed.d * (1 - k), w: bed.w, d: bed.d * k };
    case 's': return { x: bed.x, y: bed.y, w: bed.w, d: bed.d * k };
    case 'w': return { x: bed.x + bed.w * (1 - k), y: bed.y, w: bed.w * k, d: bed.d };
    default: return { x: bed.x, y: bed.y, w: bed.w * k, d: bed.d };
  }
}

/** 門的哪一側是它所屬的房間 */
export function inward(d: Door, room: Room): Side {
  const cand: Side[] = isHorizontal(d) ? ['n', 's'] : ['w', 'e'];
  const score = (s: Side) => coverage(sweep(d, s, 40), room.rects);
  return score(cand[0]) >= score(cand[1]) ? cand[0] : cand[1];
}

/** 櫃體與門在同一道牆上時，兩者邊緣的距離 */
function edgeGap(i: Item, d: Door): number | null {
  const hz = isHorizontal(d);
  if (hz) {
    const touch = Math.min(Math.abs(bottom(i) - d.y), Math.abs(i.y - bottom(d)));
    if (touch > 3 || i.back === 'e' || i.back === 'w') return null;
    return i.x >= right(d) ? i.x - right(d) : d.x >= right(i) ? d.x - right(i) : 0;
  }
  const touch = Math.min(Math.abs(right(i) - d.x), Math.abs(i.x - right(d)));
  if (touch > 3 || i.back === 'n' || i.back === 's') return null;
  return i.y >= bottom(d) ? i.y - bottom(d) : d.y >= bottom(i) ? d.y - bottom(i) : 0;
}

/** 走道拆成幾段，各段的行進方向與淨寬。轉折的那一段，寬度是沿著交界邊的那個方向。 */
export function hallLegs(rects: Rect[]): { r: Rect; hz: boolean; width: number }[] {
  // 先把共用整條邊的矩形併成一塊，免得一條走道被切成兩條窄的
  const list = rects.map(r => ({ ...r }));
  for (let again = true; again;) {
    again = false;
    for (let a = 0; a < list.length && !again; a++) for (let b = a + 1; b < list.length && !again; b++) {
      const p = list[a], q = list[b], near = (m: number, n: number) => Math.abs(m - n) < 1;
      const beside = near(p.y, q.y) && near(p.d, q.d) && (near(right(p), q.x) || near(right(q), p.x));
      const stacked = near(p.x, q.x) && near(p.w, q.w) && (near(bottom(p), q.y) || near(bottom(q), p.y));
      if (!beside && !stacked) continue;
      const x = Math.min(p.x, q.x), y = Math.min(p.y, q.y);
      list[a] = { x, y, w: Math.max(right(p), right(q)) - x, d: Math.max(bottom(p), bottom(q)) - y };
      list.splice(b, 1); again = true;
    }
  }
  const main = list[0], out = [{ r: main, hz: isHorizontal(main), width: Math.min(main.w, main.d) }];
  for (const r of list.slice(1)) {
    let hz = isHorizontal(r), width = Math.min(r.w, r.d);
    for (const q of list) {
      if (q === r) continue;
      const o = overlap(grow(r, 1), q); if (!o) continue;
      const alongX = o.w >= o.d, shared = Math.max(o.w, o.d);
      if (shared < 20) continue;
      hz = !alongX; width = Math.min(alongX ? r.w : r.d, shared); break;
    }
    out.push({ r, hz, width });
  }
  return out;
}

const THINGS = ['中島', '洗碗機', '夾層', '閣樓', '床頭櫃', '床尾櫃', '化妝櫃', '推拉門', '浴缸', '電視', '電視櫃', '沙發', '茶几', '餐桌', '餐椅', '吧台', '書桌', '書櫃', '衣櫃', '高櫃', '吊櫃', '鞋櫃', '收納櫃', '展示櫃', '電器櫃', '櫃子', '架高床', '上下鋪', '雙人床', '單人床', '掀床', '地毯', '洗衣機', '烘衣機', '冰箱', '淋浴', '植栽', '梳妝台', '屏風', '跑步機', '鋼琴', '床', '櫃'];
const knownThing = (t: string) => THINGS.includes(t);

/** 從「不要」的句子抓出東西的名稱，例如「主臥不要電視、也不要浴缸」→ 電視、浴缸 */
export function banTerms(subject: string): string[] {
  // 「床頭上方不做櫃」這種有指定位置的，不能當成全室禁止，改請人確認
  if (/上方|下方|上面|下面|旁|前面|後面|對面|窗邊|門口|之間/.test(subject)) return [];
  const out = THINGS.filter(t => t.length > 1 && subject.includes(t));
  // 較長的詞已經涵蓋的就不重複（電視櫃 → 不連電視一起禁）
  const kept = out.filter(t => !out.some(o => o !== t && o.includes(t) && !subject.split(o).join('').includes(t)));
  for (const part of subject.split(/[、，,。；;\s]|和|或|跟|以及/)) {
    const t = part.replace(/^.*?(?:不要再|不要有|不要放|不要做|不想要|不需要|不要|不做|不放|別放|別做|拿掉|禁止)/, '').replace(/^(?:任何|有|放|做|再)/, '').replace(/(?:了|喔|啦|吧)$/, '').trim();
    if (t.length >= 1 && t.length <= 8 && !kept.some(k => t.includes(k))) kept.push(t);
  }
  return kept;
}

/** 「不要」的東西出現在圖上。句子裡有寫房間名稱時，只看那個房間。 */
export function bannedItems(c: Pick<Constraint, 'subject'>, items: Item[], rooms: Room[] = []): Item[] {
  const terms = banTerms(c.subject), named = rooms.filter(r => r.name.length > 1 && c.subject.includes(r.name));
  return items.filter(i => {
    if (named.length && !named.some(r => r.id === roomOf(i, rooms)?.id)) return false;
    return terms.some(t => (t === '床' ? isBed(i) : t === '櫃' || t === '櫃子' ? i.kind === 'cabinet' : i.name.includes(t)) || (t === '電視' && i.model === 'tv') || (t === '淋浴' && i.model === 'shower'));
  });
}

export const summary = (checks: Check[]) => ({
  pass: checks.filter(c => c.status === 'pass').length,
  warn: checks.filter(c => c.status === 'warn').length,
  fail: checks.filter(c => c.status === 'fail').length,
  manual: checks.filter(c => c.status === 'manual').length,
});

/** 不過或有代價的項目，寫進版本的「代價」 */
export const costsOf = (checks: Check[]) => checks.filter(c => c.status === 'fail' || c.status === 'warn').map(c => `${c.title}：${c.detail}`);

/** 對不過的物件找最小位移，讓「不合格」數變少。鎖定的物件不動。 */
export function autoFix(p: Ctx, layout: Layout, locked: Set<string>): { layout: Layout; moved: string[] } {
  let cur = layout;
  const moved = new Set<string>();
  const score = (l: Layout) => runChecks(p, l).reduce((s, c) => s + (c.status === 'fail' ? 10 : c.status === 'warn' ? 1 : 0), 0) + overlapArea(l) / 1000;
  for (let round = 0; round < 3; round++) {
    const fails = runChecks(p, cur).filter(c => c.status === 'fail');
    const ids = [...new Set(fails.flatMap(c => c.targets))].filter(id => !locked.has(id) && cur.items.some(i => i.id === id));
    if (!ids.length) break;
    let best = score(cur), pick: Layout | null = null, who = '';
    for (const id of ids) for (const step of [5, 10, 20, 30, 45, 60]) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const cand: Layout = { ...cur, items: cur.items.map(i => i.id === id ? { ...i, x: i.x + dx * step, y: i.y + dy * step } : i) };
      const s = score(cand) + step / 100;
      if (s < best - 0.5) { best = s; pick = cand; who = id; }
    }
    if (!pick) break;
    cur = pick; moved.add(who);
  }
  return { layout: cur, moved: [...moved] };
}

const overlapArea = (l: Layout) => {
  let s = 0;
  for (let a = 0; a < l.items.length; a++) for (let b = a + 1; b < l.items.length; b++) {
    const i = l.items[a], j = l.items[b];
    if (i.under === j.id || j.under === i.id || i.model === 'rug' || j.model === 'rug' || !zOverlap(i, j)) continue;
    const o = overlap(i, j); if (o) s += area(o);
  }
  return s;
};
