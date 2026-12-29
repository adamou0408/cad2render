import type { Item, Layout, Project, Room } from './types';
import { PING, roomArea, roomOf, round } from './geometry';
import { runChecks, summary } from './checks';
import { capacity } from '../draw/elevation';

/** 住進去才發現沒地方放的東西。words 用來對照櫃體分格的用途與家具名稱。 */
const THINGS: { id: string; name: string; words: RegExp; hint: string }[] = [
  { id: 'trash', name: '垃圾桶與回收', words: /垃圾|回收/, hint: '廚房附近，三格分類約 80 寬' },
  { id: 'robot', name: '掃地機器人', words: /掃地機|機器人/, hint: '插座 FL+20，前方留空' },
  { id: 'vacuum', name: '直立吸塵器', words: /吸塵器/, hint: '淨高 125 以上，插座 FL+100' },
  { id: 'mop', name: '拖把、掃具', words: /拖把|掃具|打掃|抹布/, hint: '要有一格直立空間' },
  { id: 'laundry', name: '洗衣籃與曬衣', words: /洗衣籃|曬衣|洗衣用品/, hint: '洗衣機或衛浴旁' },
  { id: 'iron', name: '熨斗與燙衣板', words: /熨|燙衣/, hint: '燙衣板直立約 140 高' },
  { id: 'luggage', name: '行李箱', words: /行李/, hint: '29 吋約 52×34×78' },
  { id: 'season', name: '換季棉被與電扇', words: /換季|棉被|被子|電扇|風扇/, hint: '頂櫃、床下或掀床' },
  { id: 'stock', name: '衛生紙與囤貨', words: /衛生紙|囤貨|備品/, hint: '一串衛生紙約 40 深' },
  { id: 'meds', name: '藥品與文件', words: /藥|文件|文具/, hint: '上鎖或高處' },
  { id: 'coat', name: '外套與濕雨具', words: /外套|雨傘|雨具/, hint: '玄關附近，雨具要能瀝乾' },
  { id: 'shoes', name: '鞋子', words: /鞋/, hint: '一人約 8 到 12 雙' },
  { id: 'net', name: '網路機與分享器', words: /網路|分享器|弱電/, hint: '靠近弱電箱，要通風' },
  { id: 'books', name: '書與包包', words: /書(?!桌)|包包/, hint: '書 25 深，包包 35 深' },
  { id: 'kitchen', name: '小家電', words: /電器|小家電/, hint: '電鍋要抽盤散熱' },
  { id: 'tools', name: '工具箱與燈泡', words: /工具|五金|燈泡|耗材/, hint: '任何一格都可以' },
];

export function livingList(p: Project, l: Layout) {
  const spots = [
    ...l.sections.map(s => ({ t: s.use, at: `${l.items.find(i => i.id === s.cabinet)?.name ?? ''}：${s.use}` })),
    ...l.items.filter(i => i.kind === 'cabinet' && !l.sections.some(s => s.cabinet === i.id)).map(i => ({ t: `${i.name}${i.note ?? ''}`, at: i.name })),
  ];
  return THINGS.map(x => ({ ...x, at: p.places?.[x.id] || spots.find(s => x.words.test(s.t))?.at || '' }));
}

/** 兩個案子放在一起比 */
export function homeStats(p: Project) {
  const l = p.draft, s = summary(runChecks(p, l)), ping = (r: Room[]) => r.reduce((a, q) => a + roomArea(q), 0) / PING;
  const inside = p.rooms.filter(r => r.kind !== 'balcony' && r.kind !== 'acdeck'), cap = capacity(l);
  const free = (r: Room) => { const a = roomArea(r); const used = l.items.filter((i: Item) => i.model !== 'rug' && !i.under && i.z < 60 && roomOf(i, p.rooms)?.id === r.id).reduce((t, i) => t + (i.w * i.d) / 10000, 0); return a ? Math.max(0, 1 - used / a) : 0; };
  const pub = inside.filter(r => ['living', 'dining', 'kitchen'].includes(r.kind)), beds = inside.filter(r => r.kind === 'bedroom');
  const f1 = (n: number) => String(round(n));
  return [
    ['室內面積', `${f1(ping(inside))} 坪`], ['樓高', `${p.shell.height}`], ['客餐廚', `${f1(ping(pub))} 坪`],
    ['臥室', beds.map(r => `${r.name} ${f1(ping([r]))}`).join('、') || '沒有'],
    ['衛浴', `${inside.filter(r => r.kind === 'bath').length} 間`], ['陽台', `${f1(ping(p.rooms.filter(r => r.kind === 'balcony')))} 坪`],
    ['客餐廚留白', pub.length ? `${Math.round((pub.reduce((a, r) => a + free(r) * roomArea(r), 0) / pub.reduce((a, r) => a + roomArea(r), 0)) * 100)}%` : '–'],
    ['櫃內容積', `${Math.round(cap.reduce((a, c) => a + c.shelf + c.closed + c.open, 0)).toLocaleString()} 公升`],
    ['檢查', `${s.fail} 不合格、${s.warn} 代價、${s.manual} 待確認`],
  ] as [string, string][];
}
