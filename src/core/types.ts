// 單位一律公分。平面原點在室內西北角，x 往東、y 往南；高度 FL = 0。

export type Side = 'n' | 'e' | 's' | 'w';

export interface Rect { x: number; y: number; w: number; d: number }

export interface Wall extends Rect { id: string; isNew?: boolean }

export interface Win extends Rect { id: string; sill: number; head: number; balcony?: boolean }

export interface Shell {
  height: number;
  walls: Wall[];
  windows: Win[];
  columns: Rect[];
  shafts: Rect[];
  /** 由照片推估的尺寸要標 ±10% */
  estimated: boolean;
  sprinklers: { x: number; y: number }[];
}

export type RoomKind =
  | 'living' | 'dining' | 'kitchen' | 'entry' | 'hall'
  | 'bedroom' | 'bath' | 'balcony' | 'acdeck' | 'study';

/** 多邊形房間以不重疊的矩形組成 */
export interface Room { id: string; name: string; kind: RoomKind; rects: Rect[] }

export type ItemKind = 'furniture' | 'cabinet' | 'fixture';

export type Model =
  | 'box' | 'sofa' | 'bed' | 'loft' | 'table' | 'desk' | 'chair' | 'round' | 'tv'
  | 'wardrobe' | 'cabinet' | 'bookcase' | 'counter' | 'upper' | 'hood' | 'fridge'
  | 'toilet' | 'basin' | 'shower' | 'washer' | 'ac' | 'rug' | 'steps' | 'plant';

export interface Item extends Rect {
  id: string;
  name: string;
  kind: ItemKind;
  model: Model;
  /** 底部離地高 */
  z: number;
  /** 物件頂部離地高 */
  top: number;
  /** 靠背／床頭／櫃背所在的那一側 */
  back?: Side;
  color?: string;
  toCeiling?: boolean;
  /** 位在這件架高床下方，不算重疊 */
  under?: string;
  slidingDoor?: boolean;
  note?: string;
}

export type SectionType = 'door' | 'open' | 'drawer' | 'hanging' | 'shelf';

/** 櫃體立面上的一格。u 為沿牆方向的起點（從觀看者左邊算起） */
export interface CabinetSection {
  id: string;
  cabinet: string;
  u: number;
  w: number;
  z0: number;
  z1: number;
  type: SectionType;
  use: string;
  outlet?: number;
  led?: boolean;
  device?: 'robot' | 'vacuum';
  noBase?: boolean;
}

export interface Door extends Rect {
  id: string;
  name: string;
  room: string;
  /** 門片開往哪一側 */
  swing: Side;
  /** 樞軸在開口的起點（西／北）或終點（東／南） */
  hinge: 'start' | 'end';
  type: 'swing' | 'sliding';
  entrance?: boolean;
}

export interface Layout { items: Item[]; doors: Door[]; sections: CabinetSection[] }

export type ConstraintType = 'locked' | 'must' | 'ban' | 'later';

export interface Constraint {
  id: string;
  type: ConstraintType;
  subject: string;
  quote: string;
  date: string;
  active: boolean;
  /** 這條限制鎖住的物件或門 */
  targets?: string[];
}

export interface Decision {
  id: string; date: string; topic: string; chosen: string; rejected: string;
}

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'manual';

export interface Check {
  id: string;
  group: string;
  title: string;
  status: CheckStatus;
  detail: string;
  targets: string[];
}

export interface Version {
  id: string;
  no: number;
  date: string;
  note: string;
  layout: Layout;
  changes: string[];
  costs: string[];
}

export interface Gift { id: string; name: string; detail: string; due: string; confirmed: 'yes' | 'no' | 'unknown' }

export interface BudgetRow {
  id: string;
  group: 'work' | 'furniture';
  name: string;
  unit: string;
  /** 由幾何資料算數量；manual 則用 qty */
  auto?: 'partition' | 'tallCabinet' | 'slidingWardrobe' | 'floor' | 'selfBath' | 'wallPaint' | 'manual';
  qty: number;
  low: number;
  high: number;
  included: boolean;
  source: string;
  sourceUrl?: string;
}

export interface Deliverable {
  id: string; kind: string; file: string; versionNo: number; date: string; hash: string; deps: string[];
}

export interface Brief {
  name: string; address: string; deedPing: number; indoorPing: number;
  usage: string; orientation: string; family: string; studio: string; style: string;
  budgetWan: number; needs: string;
}

/** AI 效果圖；圖檔本體存在裝置上，這裡只存說明 */
export type MepKind = 'outlet' | 'switch' | 'light' | 'sprinkler' | 'water' | 'drain' | 'ac' | 'tel' | 'tv' | 'panel' | 'safety' | 'vent';
/** 建商圖或現場的機電點位 */
export interface MepPoint { id: string; kind: MepKind; x: number; y: number; label: string }

export interface Material { id: string; place: string; name: string; spec: string; source: string }

export interface AiShot { id: string; no: number; view: string; space: string; label: string; versionNo: number; verdict?: 'ok' | 'fix'; issues: string[]; fix?: string }

/** 描圖底圖：1 像素等於幾公分，以及原點在圖上的位置 */
export interface BasePlan { w: number; h: number; scale: number; ox: number; oy: number }

export interface Project {
  id: string;
  brief: Brief;
  shell: Shell;
  rooms: Room[];
  versions: Version[];
  draft: Layout;
  /** 草稿從哪一版改出來 */
  baseNo: number;
  constraints: Constraint[];
  decisions: Decision[];
  gifts: Gift[];
  budget: BudgetRow[];
  supervisionLow: number;
  supervisionHigh: number;
  deliverables: Deliverable[];
  /** 需人工確認項目的結果 */
  manual: Record<string, 'ok' | 'ng'>;
  robot: { h: number; d: number } | null;
  specs: string[];
  mep?: MepPoint[];
  materials?: Material[];
  /** 生活用品放哪裡：使用者自己指定的位置 */
  places?: Record<string, string>;
  base?: BasePlan;
  /** 自動描圖後要人核對的事；核對完才拿來排配置 */
  review?: { at: string; done: boolean; notes: { text: string; ok: boolean }[] };
  shots?: AiShot[];
  updatedAt: string;
}

export type Op =
  | { op: 'move'; id: string; x: number; y: number }
  | { op: 'resize'; id: string; w: number; d: number; top?: number }
  | { op: 'rotate'; id: string }
  | { op: 'rename'; id: string; name: string }
  | { op: 'add'; item: Item }
  | { op: 'remove'; id: string }
  | { op: 'door'; id: string; swing?: Side; hinge?: 'start' | 'end'; x?: number; y?: number };
