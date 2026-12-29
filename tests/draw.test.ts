import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { sampleProject } from '../src/core/demo';
import { drawPlan, type PlanStyle } from '../src/draw/plan';
import { capacity, drawElevation, drawSection, drawStorage, listElevations } from '../src/draw/elevation';

const p = sampleProject();
const out = process.env.DRAW_OUT;
const save = (name: string, s: { svg: string }) => { if (out) { mkdirSync(out, { recursive: true }); writeFileSync(`${out}/${name}.svg`, s.svg); } };
const meta = { version: 'v2', date: '2026-12-29' };

describe('圖面', () => {
  for (const style of ['water', 'clean', 'cad'] as PlanStyle[]) it(`平面圖 ${style}：標籤不重疊、不遺漏`, () => {
    const r = drawPlan(p, p.draft, { style, ...meta });
    save(`plan-${style}`, r);
    expect(r.overlaps).toEqual([]); expect(r.missed).toEqual([]);
    expect(r.svg).toContain('200×90'); expect(r.svg).toContain('110×40');
  });
  for (const room of p.rooms.filter(r => r.kind !== 'acdeck')) it(`單房間圖 ${room.name}`, () => {
    const r = drawPlan(p, p.draft, { style: 'clean', room: room.id, ...meta });
    save(`room-${room.id}`, r);
    expect(r.overlaps).toEqual([]); expect(r.missed).toEqual([]);
  });
  it('立面圖都畫得出來', () => {
    const refs = listElevations(p, p.draft);
    expect(refs.length).toBeGreaterThan(3);
    for (const r of refs) { const s = drawElevation(p, p.draft, r, meta.version, meta.date); save(`elev-${r.id}`, s); expect(s.overlaps).toEqual([]); expect(s.missed).toEqual([]); }
    expect(refs.map(r => drawElevation(p, p.draft, r, 'v2', 'x').svg).join()).toContain('FL+100');
  });
  it('收納分配與剖面', () => {
    const s = drawStorage(p, p.draft, meta.version, meta.date), c = drawSection(p, p.draft, meta.version, meta.date);
    save('storage', s); save('section', c);
    expect(s.missed).toEqual([]); expect(c.missed).toEqual([]);
    expect(capacity(p.draft).find(k => k.id === 'ward')!.hanging).toBe(200);
  });
  it('機電疊圖有圖例與灑水頭淨空範圍', () => {
    const r = drawPlan(p, p.draft, { style: 'cad', mep: true, ...meta }); save('mep', r);
    expect(r.svg).toContain('灑水頭 2'); expect(r.svg).toContain('r="60"');
  });
  it('使用者輸入的文字會跳脫', () => {
    const q = sampleProject(); q.brief.name = '<script>x</script>'; q.draft.items[1].name = '"><img>';
    const s = drawPlan(q, q.draft, { style: 'clean', ...meta }).svg;
    expect(s).not.toContain('<script'); expect(s).not.toContain('<img');
  });
});
