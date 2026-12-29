import { describe, expect, it } from 'vitest';
import { autoPlans, defaultPrograms, difference, headcount, NoPlan, type Program } from '../src/core/autolayout';
import { runChecks } from '../src/core/checks';
import { clone, coverage, overlap, zOverlap } from '../src/core/geometry';
import { readPrograms } from '../src/ai';
import { sampleProject } from '../src/core/demo';
import type { Layout, Project } from '../src/core/types';
import { lShape, studio, threeBed } from './homes';

const empty = (p: Project) => { p.draft.items = []; p.draft.sections = []; return p; };
const fails = (p: Project, l: Layout) => runChecks(p, l).filter(c => c.status === 'fail').map(c => c.id);
const one = (rooms: Program['rooms']): Program[] => [{ title: 'x', why: '', rooms }];
const ban = (type: 'ban' | 'later', subject: string) => ({ id: subject, type, subject, quote: subject, date: '', active: true });

describe('自動排配置', () => {
  for (const [name, make] of [['兩房', () => empty(sampleProject())], ['三房', threeBed], ['小宅', studio], ['L 型', lShape]] as const) it(`${name}：排出 3 個不同、家具沒有不合格的方案`, () => {
    // 格局本身就有的問題（例如兩扇門正對）不是家具造成的
    const p = make(), before = clone(p), old = fails(p, p.draft), out = autoPlans(p);
    expect(out.length).toBe(3);
    for (const q of out) {
      expect(fails(p, q.layout).filter(id => !old.includes(id))).toEqual([]);
      const it = q.layout.items;
      expect(new Set(it.map(i => i.id)).size).toBe(it.length);
      for (const i of it) expect(coverage(i, p.rooms.flatMap(r => r.rects))).toBeGreaterThan(0.99);
      for (const [k, i] of it.entries()) for (const j of it.slice(k + 1)) expect(!!overlap(i, j) && zOverlap(i, j)).toBe(false);
      for (const r of p.rooms.filter(r => r.kind === 'bedroom')) expect(it.some(i => i.model === 'bed' && coverage(i, r.rects) > 0.99)).toBe(true);
      expect(q.layout.doors).toEqual(p.draft.doors);
    }
    for (const [k, q] of out.entries()) for (const z of out.slice(k + 1)) expect(difference(q.layout, z.layout)).toBeGreaterThanOrEqual(2);
    expect(p).toEqual(before);
  }, 30000);

  it('放不下的東西會講出來', () => {
    const p = lShape(), bath = p.rooms.find(r => r.kind === 'bath')!; bath.rects = [{ x: 570, y: 460, w: 90, d: 150 }];
    const q = autoPlans(p, one({ [bath.id]: [{ piece: 'shower', need: true }, { piece: 'toilet', need: true }, { piece: 'basin', need: true }] }))[0];
    expect(q.missing.length).toBeGreaterThan(0); expect(q.missing[0]).toContain('浴室的');
  });
  it('「不要」和「之後再說」的東西不會排進去，也不算放不下', () => {
    const p = lShape(); p.constraints = [ban('ban', '不要電視'), ban('later', '書桌')];
    const q = autoPlans(p, defaultPrograms(p).slice(0, 1))[0];
    expect(q.layout.items.filter(i => i.model === 'tv' || i.model === 'desk')).toEqual([]);
    expect(q.missing).toEqual([]);
  });
  it('鎖定的家具留在原位', () => {
    const p = sampleProject(), bed = p.draft.items.find(i => i.model === 'bed')!;
    p.constraints = [{ ...ban('ban', '床'), type: 'locked', targets: [bed.id] }];
    for (const q of autoPlans(p, defaultPrograms(p).slice(0, 1))) expect(q.layout.items.find(i => i.id === bed.id)).toEqual(bed);
  });
  it('沒有房間或門就說明原因', () => {
    const p = studio(); p.draft.doors = [];
    expect(() => autoPlans(p)).toThrow(NoPlan);
  });
  it('從需求看出人數', () => {
    const p = studio(); p.brief.needs = '一家五口'; expect(headcount(p)).toBe(5);
    p.brief.needs = '3 個人'; expect(headcount(p)).toBe(3);
  });
  it('AI 給的方向逐欄檢查', () => {
    const p = studio(), id = p.rooms[1].id;
    const r = readPrograms({ programs: [{ title: 'A', why: 'b', rooms: { [id]: [{ piece: 'bed', size: 9999, need: true }, { piece: 'constructor' }, { piece: 'bed' }, null], nope: [{ piece: 'bed' }] } }, { title: 'B' }, null] }, p);
    expect(r).toEqual([{ title: 'A', why: 'b', rooms: { [id]: [{ piece: 'bed', need: true }] } }]);
    expect(readPrograms('x', p)).toEqual([]);
  });
});
