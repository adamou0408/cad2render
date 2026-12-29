import { describe, expect, it } from 'vitest';
import { sampleProject } from '../src/core/demo';
import { indoorMeta, leakyRooms, openingsOf, shellParts, type Part, type V3 } from '../src/core/indoor';
import { runChecks } from '../src/core/checks';

const p = sampleProject(), parts = shellParts(p);
const has = (q: { min: V3; max: V3 }, at: V3) => at.every((v, i) => v > q.min[i] && v < q.max[i]);
const solid = parts.filter(q => q.part !== 'pane');
const at = (x: number, y: number, z: number, l: Part[] = solid) => l.filter(q => has(q, [x, y, z])).map(q => q.part);

describe('室內模型', () => {
  it('柱子從地板到天花板，配置檢查沒有因此不合格', () => {
    const c = parts.filter(q => q.part === 'column');
    expect(c).toHaveLength(3);
    for (const q of c) { expect(q.min[1]).toBe(0); expect(q.max[1]).toBe(3.4); }
    expect(runChecks(p, p.draft).filter(k => k.status === 'fail')).toEqual([]);
  });
  it('每間室內都有天花板和地板，陽台沒有天花板', () => {
    for (const r of p.rooms) for (const q of r.rects) for (const [fx, fy] of [[0.01, 0.01], [0.5, 0.5], [0.99, 0.99]]) {
      const x = (q.x + q.w * fx) / 100, z = (q.y + q.d * fy) / 100;
      expect(at(x, -0.05, z)).toContain('floor');
      if (r.kind === 'balcony') { if (fy < 0.9) expect(at(x, 3.45, z)).toEqual([]); } else expect(at(x, 3.45, z)).toContain('ceiling');
    }
    expect(at(-0.06, 3.45, 3)).toContain('ceiling');
  });
  it('門窗位置的牆是空的，上下補實', () => {
    const o = openingsOf(p);
    expect(o).toHaveLength(8);
    for (const k of o) {
      const mid = k.box.min.map((v, i) => (v + k.box.max[i]) / 2) as V3;
      expect(at(...mid)).toEqual([]);
      expect(at(mid[0], k.box.max[1] + 0.05, mid[2])).toContain('wall');
      if (k.box.min[1] > 0) expect(at(mid[0], k.box.min[1] - 0.05, mid[2])).toContain('wall');
    }
  });
  it('分得出對外窗、室內門和大門', () => {
    const o = Object.fromEntries(openingsOf(p).map(k => [k.id, k]));
    expect(o.w1).toMatchObject({ name: '客廳窗', type: 'window', axis: 'z', between: ['balcony', 'living'], open: true, clear: { min: [1, 0, -0.12], max: [1.9, 2.3, 0] } });
    expect(o.w3).toMatchObject({ name: '次臥窗', axis: 'x', between: ['kid', null] });
    expect(o['d-master']).toMatchObject({ type: 'door', between: ['master', 'hall'], open: true });
    expect(o['d-main']).toMatchObject({ type: 'door', between: ['entry', null], open: false });
  });
  it('範圍只算房子本體，不含陽台', () => {
    const k = indoorMeta(p);
    expect(k.bounds).toEqual({ min: [-0.12, 0, -0.12], max: [7.52, 3.55, 6.72] });
    expect(k.columns.map(c => c.id)).toEqual(['column-1', 'column-2', 'column-3']);
  });
  it('門窗開關只影響匯出', () => {
    const q = { ...sampleProject(), airing: { w1: false } };
    expect(indoorMeta(q).openings.find(k => k.id === 'w1')!.open).toBe(false);
    expect(shellParts(q)).toEqual(parts);
  });
  it('牆有缺口時指出漏風的房間', () => {
    expect(leakyRooms(p)).toEqual([]);
    const q = sampleProject(); q.shell.walls.find(w => w.id === 'w-e')!.d = 560; q.shell.windows = q.shell.windows.filter(w => w.id !== 'w3');
    expect(leakyRooms(q)).toContain('次臥');
    expect(leakyRooms(q)).not.toContain('浴室');
  });
  it('太薄的牆加厚到 10 公分', () => {
    const q = sampleProject(); Object.assign(q.shell.walls.find(w => w.id === 'n1')!, { x: 363, w: 4 });
    for (const k of shellParts(q).filter(k => k.part === 'wall' && k.id === 'n1')) expect(k.max[0] - k.min[0]).toBeCloseTo(0.1);
  });
});
