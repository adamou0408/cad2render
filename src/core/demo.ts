// 示範案：虛構的兩房一衛毛胚屋，不是真實案場。座標為公分，(x, y) 是矩形西北角。
// 真實案子放 private/home.ts（不進 git）；有這個檔案時，建置會改用它當起始案子。
import type { BudgetRow, CabinetSection, Constraint, Item, ItemKind, Layout, Model, Project, Rect, SectionType, Version } from './types';
import { clone } from './geometry';

interface Private { homeProject(): Project; seedImages(): (readonly [string, string])[] }
const own = Object.values(import.meta.glob<Private>('../../private/home.ts', { eager: true }))[0];
/** 起始案子附的效果圖：[圖片鍵值, data URL] */
export const seedImages = () => own?.seedImages() ?? [];
export const demoProject = (): Project => own?.homeProject() ?? sampleProject();

const H = 340, OAK = '#bf9468', OAKL = '#d2ac80', GREY = '#8e8c88', GREYL = '#a9a6a0', WHITE = '#f5f4f1';
type T4 = [number, number, number, number];
const R = ([x, y, w, d]: T4): Rect => ({ x, y, w, d });

const it = (id: string, name: string, kind: ItemKind, model: Model, r: T4, z: number, top: number, extra: Partial<Item> = {}): Item => ({ id, name, kind, model, ...R(r), z, top, ...extra });
const sec = (cabinet: string, n: number, u: number, w: number, z0: number, z1: number, type: SectionType, use: string, extra: Partial<CabinetSection> = {}): CabinetSection => ({ id: `${cabinet}-${n}`, cabinet, u, w, z0, z1, type, use, ...extra });

const layout = (): Layout => ({
  items: [
    it('rug', '地毯', 'furniture', 'rug', [110, 30, 150, 180], 0, 1, { color: '#e6e1d8' }),
    it('sofa', '沙發', 'furniture', 'sofa', [2, 15, 90, 200], 0, 85, { back: 'w', color: GREY }),
    it('coffee', '茶几', 'furniture', 'round', [150, 80, 65, 65], 0, 42, { color: OAK }),
    it('tvshelf', '懸浮層板', 'furniture', 'box', [335, 35, 25, 160], 35, 50, { back: 'e', color: '#3f3f3f' }),
    it('tv', '55 吋壁掛電視', 'furniture', 'tv', [357, 54, 3, 122], 90, 159, { back: 'e', color: '#161616' }),
    it('cab-wall', '打掃收納櫃', 'cabinet', 'cabinet', [0, 222, 40, 110], 0, H, { back: 'w', color: OAKL, toCeiling: true }),
    it('fridge', '冰箱', 'fixture', 'fridge', [0, 338, 65, 65], 0, 180, { back: 'w', color: '#d5d7d8' }),
    it('counter', '廚具（一字）', 'fixture', 'counter', [0, 405, 60, 220], 0, 86, { back: 'w', color: WHITE }),
    it('upper', '吊櫃', 'cabinet', 'upper', [0, 405, 35, 140], 145, H, { back: 'w', color: WHITE, toCeiling: true }),
    it('hood', '排油煙機', 'fixture', 'hood', [0, 548, 45, 72], 150, 190, { back: 'w', color: '#1a1a1a' }),
    it('table', '餐桌', 'furniture', 'table', [280, 450, 80, 140], 0, 76, { color: OAKL }),
    it('ch1', '餐椅', 'furniture', 'chair', [226, 465, 52, 46], 0, 85, { back: 'w', color: GREYL }),
    it('ch2', '餐椅', 'furniture', 'chair', [226, 530, 52, 46], 0, 85, { back: 'w', color: GREYL }),
    it('shoe', '鞋櫃', 'cabinet', 'cabinet', [245, 622, 115, 38], 0, 240, { back: 's', color: OAKL }),
    it('bed', '雙人床', 'furniture', 'bed', [400, 5, 152, 182], 0, 55, { back: 'n', color: GREY }),
    it('ward', '滑門衣櫃', 'cabinet', 'wardrobe', [680, 60, 60, 200], 0, H, { back: 'e', color: OAK, toCeiling: true, slidingDoor: true }),
    it('loft', '架高床', 'furniture', 'loft', [535, 452, 200, 105], 120, 160, { back: 'e', color: '#d8bd95' }),
    it('desk', '書桌', 'furniture', 'desk', [600, 605, 120, 55], 0, 75, { back: 's', color: OAKL }),
    it('desk-ch', '書桌椅', 'furniture', 'chair', [639, 560, 42, 42], 0, 90, { back: 'n', color: GREYL }),
    it('ward2', '衣櫃', 'cabinet', 'wardrobe', [372, 602, 120, 58], 0, 240, { back: 's', color: OAK }),
    it('shower', '淋浴區', 'fixture', 'shower', [650, 280, 90, 90], 0, 200, { color: '#8f8d89' }),
    it('toilet', '馬桶', 'fixture', 'toilet', [678, 385, 62, 46], 0, 75, { back: 'e', color: '#fafafa' }),
    it('basin', '浴櫃', 'fixture', 'basin', [585, 380, 75, 60], 30, 85, { back: 's', color: OAK }),
    it('washer', '洗衣機', 'fixture', 'washer', [30, -95, 62, 62], 0, 100, { color: '#f2f2f0' }),
  ],
  doors: [
    { id: 'd-main', name: '大門', room: 'entry', x: 130, y: 660, w: 100, d: 12, swing: 's', hinge: 'start', type: 'swing', entrance: true },
    { id: 'd-master', name: '主臥門', room: 'master', x: 400, y: 270, w: 80, d: 10, swing: 'n', hinge: 'start', type: 'swing' },
    { id: 'd-kid', name: '次臥門', room: 'kid', x: 385, y: 440, w: 80, d: 10, swing: 's', hinge: 'start', type: 'swing' },
    { id: 'd-bath', name: '浴室門', room: 'bath', x: 500, y: 300, w: 10, d: 75, swing: 'e', hinge: 'start', type: 'swing' },
  ],
  sections: [
    sec('cab-wall', 1, 0, 110, 240, H, 'door', '換季、囤貨'), sec('cab-wall', 2, 0, 45, 0, 240, 'open', '直立吸塵器', { outlet: 100, device: 'vacuum' }),
    sec('cab-wall', 3, 45, 65, 55, 240, 'door', '清潔劑、抹布'), sec('cab-wall', 4, 45, 65, 0, 55, 'open', '掃地機器人', { outlet: 20, device: 'robot', noBase: true }),
    sec('shoe', 1, 0, 115, 110, 240, 'door', '鞋類'), sec('shoe', 2, 0, 115, 85, 110, 'open', '鑰匙'), sec('shoe', 3, 0, 115, 0, 85, 'door', '鞋類'),
    sec('ward', 1, 0, 200, 240, H, 'door', '換季棉被'), sec('ward', 2, 0, 200, 0, 240, 'hanging', '衣物'),
    sec('ward2', 1, 0, 120, 0, 240, 'hanging', '次臥衣物'),
  ],
});

const D = '2026-01';
const lock = (id: string, subject: string, quote: string, targets: string[]): Constraint => ({ id, type: 'locked', subject, quote, date: D, active: true, targets });

/** 虛構示範案 */
export function sampleProject(): Project {
  const now = layout(), before = layout();
  before.items.find(i => i.id === 'cab-wall')!.w = 35;
  const wall = (id: string, r: T4, isNew = false) => ({ id, ...R(r), isNew });
  return {
    id: 'demo-home',
    brief: { name: '示範案 兩房一衛', address: '', deedPing: 0, indoorPing: 0, usage: '', orientation: '陽台朝北', family: '', studio: '', style: '日系木質，明亮開闊', budgetWan: 0, needs: '兩房一衛，收納到頂。' },
    shell: {
      height: H, estimated: false, sprinklers: [],
      walls: [
        wall('w-w', [-12, -12, 12, 684]), wall('w-n', [-12, -12, 764, 12]), wall('w-e', [740, -12, 12, 684]), wall('w-s', [-12, 660, 764, 12]),
        wall('n1', [360, 0, 10, 280], true), wall('n2', [370, 270, 370, 10], true), wall('n3', [360, 440, 10, 220], true), wall('n4', [370, 440, 370, 10], true), wall('n5', [500, 280, 10, 160], true),
      ],
      windows: [{ id: 'w1', ...R([100, -12, 180, 12]), sill: 0, head: 230, balcony: true }, { id: 'w2', ...R([570, -12, 150, 12]), sill: 90, head: 230 }, { id: 'w3', ...R([740, 570, 12, 80]), sill: 90, head: 230 }, { id: 'w4', ...R([740, 372, 12, 50]), sill: 130, head: 220 }],
      columns: [R([700, 0, 40, 50]), R([0, 628, 40, 32]), R([345, 245, 40, 40])], shafts: [],
    },
    rooms: [
      { id: 'living', name: '客廳', kind: 'living', rects: [R([0, 0, 360, 280]), R([0, 280, 360, 55])] },
      { id: 'dining', name: '餐廚', kind: 'dining', rects: [R([0, 335, 360, 225]), R([0, 560, 100, 100]), R([260, 560, 100, 60])] },
      { id: 'entry', name: '玄關', kind: 'entry', rects: [R([100, 560, 160, 100]), R([260, 620, 100, 40])] },
      { id: 'hall', name: '走道', kind: 'hall', rects: [R([360, 280, 140, 160])] },
      { id: 'master', name: '主臥', kind: 'bedroom', rects: [R([370, 0, 370, 270])] },
      { id: 'kid', name: '次臥', kind: 'bedroom', rects: [R([370, 450, 370, 210])] },
      { id: 'bath', name: '浴室', kind: 'bath', rects: [R([510, 280, 230, 160])] },
      { id: 'balcony', name: '陽台', kind: 'balcony', rects: [R([0, -112, 360, 100])] },
    ],
    versions: [
      { id: 'v1', no: 1, date: D, note: '第一版', layout: before, changes: ['第一版'], costs: [] },
      { id: 'v2', no: 2, date: D, note: '打掃櫃加深', layout: clone(now), changes: ['打掃收納櫃 35 改為 40 深'], costs: [] },
    ] satisfies Version[],
    draft: now, baseNo: 2,
    constraints: [
      lock('c-door', '大門位置與外開', '大門不能動', ['d-main']), lock('c-counter', '一字廚具 220 公分', '廚具不能改', ['counter']),
      { id: 'c-island', type: 'ban', subject: '廚房不要中島', quote: '不要中島', date: D, active: true },
    ],
    decisions: [{ id: 'k1', date: D, topic: '衣櫃門', chosen: '滑門', rejected: '開門（走道不夠）' }],
    gifts: [{ id: 'g1', name: '牆面水泥漆', detail: '全室', due: '', confirmed: 'yes' }, { id: 'g2', name: '地板', detail: '全室', due: '', confirmed: 'yes' }],
    budget: defaultBudget(), supervisionLow: 5, supervisionHigh: 10, deliverables: [], manual: {}, robot: null, specs: ['床頭上方不做櫃。'],
    mep: [
      { id: 'm1', kind: 'sprinkler', x: 180, y: 230, label: '灑水頭' }, { id: 'm2', kind: 'sprinkler', x: 600, y: 215, label: '灑水頭' }, { id: 'm3', kind: 'outlet', x: 20, y: 270, label: '插座' },
      { id: 'm4', kind: 'tv', x: 350, y: 115, label: '電視出線口' }, { id: 'm5', kind: 'light', x: 180, y: 140, label: '燈' }, { id: 'm6', kind: 'switch', x: 495, y: 420, label: '開關' },
    ],
    materials: [{ id: 'mt1', place: '全室', name: '地板', spec: '超耐磨木地板，橡木色', source: '示範' }],
    updatedAt: '',
  };
}

const OLD = '規格書參考價，用前重查';
export const defaultBudget = (): BudgetRow[] => {
  const b = (id: string, name: string, unit: string, auto: BudgetRow['auto'], qty: number, low: number, high: number, included = false, source = OLD): BudgetRow =>
    ({ id, group: 'work', name, unit, auto, qty, low, high, included, source });
  const f = (id: string, name: string, low: number, high: number): BudgetRow =>
    ({ id, group: 'furniture', name, unit: '式', auto: 'manual', qty: 1, low, high, included: false, source: '規格書總額區間' });
  return [
    b('b1', '新作隔間（白磚）', '坪', 'partition', 0, 3500, 4000),
    b('b2', '水電', '坪', 'floor', 0, 9000, 13000),
    b('b3', '乾濕分離浴室（自做）', '間', 'selfBath', 0, 150000, 250000),
    b('b4', '浴室防水（自做）', '間', 'selfBath', 0, 6000, 10000),
    b('b5', '到頂高櫃', '尺', 'tallCabinet', 0, 3800, 5500),
    b('b6', '滑門衣櫃', '尺', 'slidingWardrobe', 0, 4500, 6500),
    b('b7', '牆面水泥漆', '坪', 'wallPaint', 0, 300, 500, true, '建商已附'),
    b('b8', '地板', '坪', 'floor', 0, 5000, 8500, true, '建商已附'),
    f('f1', '家具與家電', 350000, 650000),
  ];
};

export function blankProject(name: string): Project {
  const p = sampleProject();
  return {
    ...p,
    id: 'p' + Date.now().toString(36),
    brief: { name, address: '', deedPing: 0, indoorPing: 0, usage: '', orientation: '', family: '', studio: '', style: '', budgetWan: 0, needs: '' },
    shell: { height: 300, walls: [], windows: [], columns: [], shafts: [], estimated: true, sprinklers: [] },
    rooms: [], versions: [], draft: { items: [], doors: [], sections: [] }, baseNo: 0,
    constraints: [], decisions: [], gifts: [], deliverables: [], manual: {}, robot: null, specs: [], mep: [], materials: [],
    budget: defaultBudget().map(b => ({ ...b, included: false, source: OLD })),
  };
}
