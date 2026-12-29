import type { BudgetRow, Layout, Project } from './types';
import { faceSize, isHorizontal, PING, roomArea, round } from './geometry';

const CHI = 30.3;

/** 由幾何資料算各工項數量 */
export function quantities(p: Pick<Project, 'shell' | 'rooms'>, layout: Layout) {
  const indoor = p.rooms.filter(r => r.kind !== 'balcony' && r.kind !== 'acdeck');
  const newWalls = p.shell.walls.filter(w => w.isNew);
  const wallLen = newWalls.reduce((s, w) => s + (isHorizontal(w) ? w.w : w.d), 0);
  const cabs = layout.items.filter(i => i.kind === 'cabinet' && i.top - i.z >= 200);
  const chi = (list: typeof cabs) => round(list.reduce((s, i) => s + faceSize(i).width, 0) / CHI);
  const perimeter = indoor.filter(r => r.kind !== 'bath').reduce((s, r) => s + r.rects.reduce((t, q) => t + 2 * (q.w + q.d), 0), 0);
  return {
    partition: round((wallLen * p.shell.height) / 10000 / PING),
    tallCabinet: chi(cabs.filter(c => !c.slidingDoor)),
    slidingWardrobe: chi(cabs.filter(c => c.slidingDoor)),
    floor: round(indoor.reduce((s, r) => s + roomArea(r), 0) / PING),
    selfBath: Math.max(0, indoor.filter(r => r.kind === 'bath').length - 1),
    wallPaint: round((perimeter * p.shell.height) / 10000 / PING),
    manual: 0,
  };
}

export interface BudgetLine extends BudgetRow { amount: number; lowSum: number; highSum: number }

export function computeBudget(p: Project, layout: Layout) {
  const q = quantities(p, layout);
  const lines: BudgetLine[] = p.budget.map(b => {
    const amount = !b.auto || b.auto === 'manual' ? b.qty : q[b.auto];
    return { ...b, amount, lowSum: b.included ? 0 : amount * b.low, highSum: b.included ? 0 : amount * b.high };
  });
  const sum = (g: BudgetRow['group'], k: 'lowSum' | 'highSum') => lines.filter(l => l.group === g).reduce((s, l) => s + l[k], 0);
  const wl = sum('work', 'lowSum'), wh = sum('work', 'highSum');
  const work = { low: wl * (1 + p.supervisionLow / 100), high: wh * (1 + p.supervisionHigh / 100) };
  const furniture = { low: sum('furniture', 'lowSum'), high: sum('furniture', 'highSum') };
  const total = { low: work.low + furniture.low, high: work.high + furniture.high };
  const suggest = (r: { low: number; high: number }) => r.low + (r.high - r.low) * 0.5;
  return { lines, work, furniture, total, suggest: { work: suggest(work), furniture: suggest(furniture), total: suggest(total) } };
}

export const wan = (n: number) => `${round(n / 10000, n >= 1e6 ? 0 : 1)} 萬`;
