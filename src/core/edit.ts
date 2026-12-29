import type { Constraint, Item, Layout, Op, Project, Side } from './types';
import { clone, doorWidth, isHorizontal, round } from './geometry';

export const lockedIds = (cs: Constraint[]) => new Set(cs.filter(c => c.active && c.type === 'locked').flatMap(c => c.targets ?? []));

const turn: Record<Side, Side> = { n: 'e', e: 's', s: 'w', w: 'n' };
const num = (v: unknown) => { const n = Number(v); if (!Number.isFinite(n)) throw new Error('數值不對'); return round(n); };

export interface Applied { layout: Layout; rejected: string[] }

/** 套用修改。碰到「不可動」的物件就擋下，並附上原話。 */
export function applyOps(layout: Layout, ops: Op[], constraints: Constraint[]): Applied {
  const next = clone(layout), rejected: string[] = [];
  const lock = (id: string) => constraints.find(c => c.active && c.type === 'locked' && c.targets?.includes(id));
  for (const op of ops) {
    try {
      if (op.op === 'add') {
        const it = op.item;
        if (!it?.name || !it.id) throw new Error('缺名稱');
        for (const k of ['x', 'y', 'w', 'd', 'z', 'top'] as const) it[k] = num(it[k]);
        if (it.w <= 0 || it.d <= 0 || it.top <= it.z) throw new Error('尺寸不對');
        if (next.items.some(i => i.id === it.id)) it.id += Math.random().toString(36).slice(2, 5);
        next.items.push(it);
        continue;
      }
      const c = lock(op.id);
      const name = next.items.find(i => i.id === op.id)?.name ?? next.doors.find(d => d.id === op.id)?.name ?? op.id;
      if (c) { rejected.push(`${name}沒有改：「${c.quote}」`); continue; }
      if (op.op === 'door') {
        const d = next.doors.find(x => x.id === op.id);
        if (!d) { rejected.push(`找不到門 ${op.id}`); continue; }
        if (op.swing) d.swing = op.swing;
        if (op.hinge) d.hinge = op.hinge;
        if (op.x !== undefined) d.x = num(op.x);
        if (op.y !== undefined) d.y = num(op.y);
        continue;
      }
      const i = next.items.find(x => x.id === op.id);
      if (!i) { rejected.push(`找不到物件 ${op.id}`); continue; }
      switch (op.op) {
        case 'move': i.x = num(op.x); i.y = num(op.y); break;
        case 'resize': {
          const w = num(op.w), d = num(op.d);
          if (w <= 0 || d <= 0) throw new Error('尺寸要大於 0');
          scaleSections(next, i, w, d);
          i.w = w; i.d = d;
          if (op.top !== undefined) i.top = num(op.top);
          break;
        }
        case 'rotate': [i.w, i.d] = [i.d, i.w]; if (i.back) i.back = turn[i.back]; break;
        case 'rename': i.name = String(op.name).slice(0, 40); break;
        case 'remove':
          next.items = next.items.filter(x => x.id !== i.id);
          next.sections = next.sections.filter(s => s.cabinet !== i.id);
          break;
      }
    } catch (e) { rejected.push(`有一項修改格式不對：${(e as Error).message}`); }
  }
  return { layout: next, rejected };
}

/** 櫃體寬度改變時，分格等比例跟著縮放 */
function scaleSections(l: Layout, i: Item, w: number, d: number) {
  const side = i.back === 'e' || i.back === 'w';
  const k = (side ? d : w) / (side ? i.d : i.w);
  if (Math.abs(k - 1) < 1e-6) return;
  for (const s of l.sections) if (s.cabinet === i.id) { s.u = round(s.u * k); s.w = round(s.w * k); }
}

const size = (i: { w: number; d: number }) => `${round(i.w)}×${round(i.d)}`;

/** 「改了什麼」 */
export function diff(a: Layout, b: Layout): string[] {
  const out: string[] = [];
  const dir = (dx: number, dy: number) => [dx > 0 ? `往東 ${round(dx)}` : dx < 0 ? `往西 ${round(-dx)}` : '', dy > 0 ? `往南 ${round(dy)}` : dy < 0 ? `往北 ${round(-dy)}` : ''].filter(Boolean).join('、');
  for (const i of b.items) {
    const o = a.items.find(x => x.id === i.id);
    if (!o) { out.push(`新增${i.name} ${size(i)}`); continue; }
    const bits: string[] = [];
    if (o.name !== i.name) bits.push(`改名為${i.name}`);
    if (o.back !== i.back && o.w === i.d && o.d === i.w) bits.push('轉 90 度');
    else if (o.w !== i.w || o.d !== i.d) bits.push(`${size(o)} 改為 ${size(i)}`);
    if (o.top !== i.top) bits.push(`頂高 ${o.top} 改為 ${i.top}`);
    if (o.x !== i.x || o.y !== i.y) bits.push(dir(i.x - o.x, i.y - o.y));
    if (o.color !== i.color) bits.push('換色');
    if (bits.length) out.push(`${o.name}：${bits.join('，')}`);
  }
  for (const o of a.items) if (!b.items.some(i => i.id === o.id)) out.push(`移除${o.name} ${size(o)}`);
  for (const d of b.doors) {
    const o = a.doors.find(x => x.id === d.id);
    if (!o) out.push(`新增${d.name}，寬 ${doorWidth(d)}`);
    else if (JSON.stringify(o) !== JSON.stringify(d)) out.push(`${d.name}：${o.x !== d.x || o.y !== d.y ? `移動 ${dir(d.x - o.x, d.y - o.y)}` : '改開門方向'}`);
  }
  for (const o of a.doors) if (!b.doors.some(d => d.id === o.id)) out.push(`移除${o.name}`);
  const key = (l: Layout, id: string) => JSON.stringify(l.sections.filter(s => s.cabinet === id));
  for (const i of b.items) if (a.items.some(o => o.id === i.id) && key(a, i.id) !== key(b, i.id)) out.push(`${i.name}：內部分格調整`);
  return out;
}

export const nextNo = (p: Project) => Math.max(0, ...p.versions.map(v => v.no)) + 1;
export const flipHinge = (h: 'start' | 'end') => (h === 'start' ? 'end' : 'start');
export const doorAxis = isHorizontal;
