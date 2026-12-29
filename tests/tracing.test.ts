import { describe, expect, it } from 'vitest';
import { buildTrace, readTrace, scaleFrom } from '../src/core/tracing';
import { bottom, doorWidth, right } from '../src/core/geometry';
import type { Project } from '../src/core/types';
import { sampleProject } from '../src/core/demo';
import { fake } from './fakeplan';
import { lShape, studio, threeBed } from './homes';

const homes = (): [string, Project][] => [['兩房', sampleProject()], ['三房', threeBed()], ['小宅', studio()], ['L 型', lShape()]];

describe('自動描圖', () => {
  for (const [name, p] of homes()) for (const hollow of [false, true]) for (const seed of [7, 21, 99]) it(`${name} ${seed}：模型偏了約 1%，${hollow ? '空心' : '實心'}牆描出來誤差在 2% 內`, () => {
    const f = fake(p, { noise: 8, hollow, seed }), t = buildTrace(readTrace(f.said), f.img, f.g, 1);
    expect(t.rooms.map(r => r.name)).toEqual(p.rooms.map(r => r.name));
    expect(t.doors.length).toBe(p.draft.doors.length);
    expect(t.windows.length).toBe(p.shell.windows.length);
    // 門寬要準，不然會冒出假的「門太窄」
    expect(p.draft.doors.flatMap((d, k) => { const n = doorWidth(t.doors[k]); return Math.abs(doorWidth(d) - n) > 3 ? [`${d.name} ${doorWidth(d)}→${n}`] : []; })).toEqual([]);
    // 每間房間的長寬
    const bad: string[] = [];
    p.rooms.forEach((r, k) => r.rects.length === 1 && (['w', 'd'] as const).forEach(s => { const a = r.rects[0][s], b = t.rooms[k].rects[0]?.[s] ?? 0; const walled = !['hall', 'entry', 'balcony', 'kitchen', 'living'].includes(r.kind); if (walled && Math.abs(b - a) > Math.max(3, a * 0.02)) bad.push(`${r.name} ${s} ${a}→${b}`); }));
    expect(bad).toEqual([]);
    expect(t.doors.find(d => d.entrance)!.swing).toBe(p.draft.doors.find(d => d.entrance)!.swing);
    for (const [i, a] of t.rooms.flatMap(r => r.rects).entries()) for (const b of t.rooms.flatMap(r => r.rects).slice(i + 1)) expect(Math.min(right(a), right(b)) - Math.max(a.x, b.x) > 1 && Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y) > 1).toBe(false);
  });
  it('沒有尺寸標註就說比例是暫定的，不會假裝知道', () => {
    const f = fake(threeBed(), { noise: 3, dims: false }), t = buildTrace(readTrace(f.said), f.img, f.g, 0.7);
    expect(t.scaled).toBe(false); expect(t.base.scale).toBe(0.7); expect(t.review.join()).toContain('比例是暫定的');
  });
  it('一個讀錯的標註不會帶歪比例', () => {
    const s = scaleFrom([{ px: 100, cm: 200 }, { px: 201, cm: 400 }, { px: 150, cm: 300 }, { px: 100, cm: 2000 }]);
    expect(s.scale).toBeCloseTo(2, 1); expect(s.odd).toBe(1);
  });
  it('亂七八糟的回覆不會壞掉', () => {
    for (const v of [null, 'x', {}, { walls: [{ x1: 'a' }, null, { x1: -900, y1: 0, x2: 5, y2: 5 }], rooms: [{ name: 1, rects: [[1, 2], 'x'] }], doors: 5 }]) expect(buildTrace(readTrace(v), { w: 100, h: 100 }, null, 1).walls).toEqual([]);
  });
  it('斜牆會講出來，不會默默畫成直的', () => {
    const t = buildTrace(readTrace({ walls: [{ x1: 0, y1: 0, x2: 500, y2: 400 }], slanted: true }), { w: 1000, h: 1000 }, null, 1);
    expect(t.walls).toEqual([]); expect(t.review.join()).toContain('斜牆');
  });
});
