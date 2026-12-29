import { describe, expect, it } from 'vitest';
import { readBrief, readProposal } from '../src/ai';
import { applyOps, lockedIds } from '../src/core/edit';
import { sampleProject } from '../src/core/demo';
import { fixPrompt, handoffText, scenePrompt, shotFile } from '../src/core/prompt';
import { describeRoom, makeViews } from '../src/core/views';
import { openingOn, snap, wallFrom } from '../src/ui/trace';
import { bounds } from '../src/core/geometry';

const p = sampleProject();
const view = (id: string) => makeViews(p).find(v => v.id === id)!;

describe('AI 效果圖提示詞', () => {
  it('客廳往北看時，沙發在左、電視在右', () => {
    const d = describeRoom(p, p.draft, view('living-eye'));
    expect(d.left.join()).toContain('沙發');
    expect(d.right.join()).toContain('電視');
  });
  it('有固定的對齊句、尺寸與鏡頭方向', () => {
    const t = scenePrompt(p, p.draft, view('living-eye'), 'day', '客廳');
    expect(t).toContain('完全照第二張的角度、格局和家具位置');
    expect(t).toContain('200×90');
    expect(t).toMatch(/往北看/);
  });
  it('人眼視角站在屋內', () => {
    for (const v of makeViews(p).filter(v => v.id.endsWith('-eye'))) {
      const [x, , z] = v.pos;
      expect(p.rooms.some(r => r.rects.some(q => x * 100 >= q.x && x * 100 <= q.x + q.w && z * 100 >= q.y && z * 100 <= q.y + q.d)), v.name).toBe(true);
    }
  });
  it('檔名與修正提示詞', () => {
    expect(shotFile(2, '小孩房 A', 'B')).toBe('02B-小孩房A.png');
    expect(shotFile(2, '客廳', '比較')).toBe('02-客廳-比較.png');
    expect(fixPrompt(['床改成上下鋪'], '主臥')).toContain('1. 床改成上下鋪');
  });
});

describe('模型回覆不可信', () => {
  it('丟掉不認得的動作與欄位', () => {
    const r = readProposal({ reply: 1, options: [{ ops: [{ op: 'explode', id: 'sofa' }, { op: 'move', id: 'sofa', x: 5, y: 5 }, { op: 'add', item: { name: 'X', model: 'zzz' } }, null] }], remember: [{ type: 'nope', subject: 'a' }] });
    expect(r.options[0].ops.map(o => o.op)).toEqual(['move', 'add']);
    expect(r.remember).toHaveLength(0);
    expect(readProposal(null).options).toEqual([]);
  });
  it('座標不是數字就擋下，不會寫進圖裡', () => {
    const a = applyOps(p.draft, readProposal({ options: [{ ops: [{ op: 'move', id: 'sofa', x: 'abc', y: 1 }, { op: 'add', item: { name: 'X' } }] }] }).options[0].ops, p.constraints);
    expect(a.rejected).toHaveLength(2);
    expect(a.layout).toEqual(p.draft);
  });
  it('鎖定的東西改不動', () => {
    const id = [...lockedIds(p.constraints)].find(x => p.draft.items.some(i => i.id === x))!;
    expect(applyOps(p.draft, [{ op: 'remove', id }], p.constraints).layout).toEqual(p.draft);
  });
  it('讀文件只收合理的值', () => {
    const r = readBrief({ brief: { name: 'A', deedPing: 'x' }, height: 12, gifts: [{ name: 'g' }, {}] });
    expect(r.brief).toEqual({ name: 'A' }); expect(r.height).toBe(0); expect(r.gifts).toHaveLength(1);
  });
});

describe('描圖', () => {
  const shell = { ...p.shell, walls: [{ id: 'a', x: 0, y: -10, w: 300, d: 10 }], columns: [], windows: [] };
  it('牆拉直、厚度置中', () => expect(wallFrom([0, 0], [200, 7], 12)).toEqual({ x: 0, y: -6, w: 200, d: 12 }));
  it('靠近牆邊會吸附，否則取整數', () => { expect(snap(296, 'x', shell, 8)).toBe(300); expect(snap(150.4, 'x', shell, 8)).toBe(150); });
  it('開口只能在牆上，厚度跟著牆', () => { expect(openingOn(shell, [50, -4], [130, -6])).toEqual({ x: 50, y: -10, w: 80, d: 10 }); expect(openingOn(shell, [50, 200], [130, 200])).toBeNull(); });
});

it('施工包說明列出不可動、插座與代價', () => {
  const t = handoffText(p, p.draft, 2, ['走道 87'], ['x']);
  expect(t).toContain('插座 FL+20'); expect(t).toContain('走道 87'); expect(t).toContain('| 全室 | 地板 |'); expect(t).toContain('200×60');
  expect(bounds(p.rooms.flatMap(r => r.rects)).w).toBeGreaterThan(700);
});
