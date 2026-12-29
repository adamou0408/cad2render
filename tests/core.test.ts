import { describe, expect, it } from 'vitest';
import { sampleProject } from '../src/core/demo';
import { autoFix, runChecks, summary } from '../src/core/checks';
import { applyOps, diff, lockedIds } from '../src/core/edit';
import { computeBudget, quantities } from '../src/core/budget';
import { homeStats, livingList } from '../src/core/living';
import { layoutHash, solidWalls } from '../src/core/geometry';

const p = sampleProject();
const find = (id: string, l = p.draft, q = p) => runChecks(q, l).find(c => c.id === id);
const edit = (...ops: Parameters<typeof applyOps>[1]) => applyOps(p.draft, ops, []).layout;

describe('示範案檢查', () => {
  it('沒有不合格項目', () => {
    expect(runChecks(p, p.draft).filter(c => c.status === 'fail').map(c => `${c.id} ${c.detail}`)).toEqual([]);
  });
  it('掃地機器人型號會影響結果', () => {
    const id = 'robot-cab-wall-4';
    expect(find(id)!.status).toBe('manual');
    expect(find(id, p.draft, { ...p, robot: { h: 50, d: 36 } })!.status).toBe('pass');
    expect(find(id, p.draft, { ...p, robot: { h: 50, d: 45 } })!.status).toBe('fail');
  });
});

describe('機電點位', () => {
  it('到頂櫃蓋住灑水頭就不合格', () => {
    const l = edit({ op: 'move', id: 'ward', x: 570, y: 60 });
    expect(find('sprinkler', l)).toMatchObject({ status: 'fail', targets: ['ward'] });
    expect(find('sprinkler', l)!.detail).toContain('直接蓋住');
  });
  it('矮於灑水頭下 45 公分就沒問題', () => {
    expect(find('sprinkler', edit({ op: 'move', id: 'ward', x: 570, y: 60 }, { op: 'resize', id: 'ward', w: 60, d: 200, top: 290 }))!.status).toBe('pass');
  });
  it('列出被櫃體擋住的插座，並提醒電視離出線口太遠', () => {
    expect(find('mep-hidden')!.detail).toContain('打掃收納櫃後面有插座');
    expect(find('tvline-tv')!.status).toBe('pass');
    expect(find('tvline-tv', edit({ op: 'move', id: 'tv', x: 0, y: 100 }))!.status).toBe('warn');
  });
});

describe('抓得到錯誤', () => {
  it('重疊、穿牆、擋門', () => {
    expect(find('overlap', edit({ op: 'move', id: 'coffee', x: 60, y: 100 }))!.status).toBe('fail');
    expect(find('inside', edit({ op: 'move', id: 'sofa', x: -40, y: 15 }))!.status).toBe('fail');
    expect(find('sweep-d-kid', edit({ op: 'move', id: 'ward2', x: 372, y: 460 }))!.status).toBe('fail');
  });
  it('床側走道不足', () => expect(find('side-bed', edit({ op: 'resize', id: 'bed', w: 240, d: 182 }))!.status).toBe('fail'));
  it('「不要」的東西出現就不合格', () => {
    const l = edit({ op: 'add', item: { id: 'isl', name: '中島', kind: 'furniture', model: 'box', x: 130, y: 420, w: 60, d: 100, z: 0, top: 90 } });
    expect(find('ban-c-island', l)!.status).toBe('fail');
  });
  it('自動調整能解掉重疊，且不動鎖定物件', () => {
    const r = autoFix(p, edit({ op: 'move', id: 'coffee', x: 75, y: 80 }), lockedIds(p.constraints));
    expect(summary(runChecks(p, r.layout)).fail).toBe(0);
    expect(r.moved).toEqual(['coffee']);
  });
});

describe('修改與版本', () => {
  it('鎖定的物件改不動，並附原話', () => {
    const r = applyOps(p.draft, [{ op: 'resize', id: 'counter', w: 60, d: 240 }, { op: 'move', id: 'd-main', x: 0, y: 0 }], p.constraints);
    expect(r.rejected).toHaveLength(2); expect(r.rejected[0]).toContain('廚具不能改');
    expect(diff(p.draft, r.layout)).toEqual([]);
  });
  it('只改指定的物件', () => expect(diff(p.draft, edit({ op: 'move', id: 'coffee', x: 160, y: 80 }))).toEqual(['茶几：往東 10']));
  it('兩版的差異', () => expect(diff(p.versions[0].layout, p.versions[1].layout).join()).toContain('35×110 改為 40×110'));
  it('只影響到相關圖面的指紋', () => {
    const r = edit({ op: 'move', id: 'coffee', x: 160, y: 80 });
    expect(layoutHash(r, ['*'])).not.toBe(layoutHash(p.draft, ['*']));
    expect(layoutHash(r, ['cab-wall'])).toBe(layoutHash(p.draft, ['cab-wall']));
  });
  it('壞掉的 AI 回覆不會弄壞配置', () => {
    const r = applyOps(p.draft, [{ op: 'move', id: 'sofa', x: 'abc', y: 1 } as never, { op: 'remove', id: 'nope' }], []);
    expect(r.rejected).toHaveLength(2); expect(diff(p.draft, r.layout)).toEqual([]);
  });
});

describe('數量與生活用品', () => {
  it('櫃體加長，預算跟著變', () => {
    const l = edit({ op: 'resize', id: 'cab-wall', w: 40, d: 140.3 });
    expect(quantities(p, l).tallCabinet - quantities(p, p.draft).tallCabinet).toBeCloseTo(1, 0);
    expect(computeBudget(p, l).total.high).toBeGreaterThan(computeBudget(p, p.draft).total.high);
  });
  it('門窗位置沒有牆', () => {
    for (const s of solidWalls(p.shell, p.draft.doors)) for (const d of p.draft.doors)
      expect(s.x < d.x + d.w && s.x + s.w > d.x && s.y < d.y + d.d && s.y + s.d > d.y).toBe(false);
  });
  it('知道哪些東西還沒地方放，也能自己指定', () => {
    const at = (id: string, q = p) => livingList(q, q.draft).find(x => x.id === id)!.at;
    expect(at('shoes')).toContain('鞋櫃'); expect(at('luggage')).toBe(''); expect(at('books')).toBe('');
    expect(at('luggage', { ...p, places: { luggage: '床下' } })).toBe('床下');
  });
  it('兩個家的比較表欄位一致', () => expect(homeStats(p).map(x => x[0])).toEqual(homeStats({ ...p, rooms: [] }).map(x => x[0])));
});

describe('別人的案子也要檢查得到', () => {
  const add = (name: string, model: 'box' | 'tv' = 'box', x = 420, y = 200) => edit({ op: 'add', item: { id: 'n1', name, kind: 'furniture', model, x, y, w: 60, d: 50, z: 0, top: 60 } });
  const ban = (subject: string) => ({ ...p, constraints: [{ id: 'b', type: 'ban' as const, subject, quote: subject, date: '', active: true }] });
  it('「不要」不限於固定幾個詞', () => {
    expect(find('ban-b', add('獨立浴缸'), ban('不要浴缸'))!.status).toBe('fail');
    expect(find('ban-b', add('貓跳台'), ban('家裡不要貓跳台'))!.status).toBe('fail');
    expect(find('ban-b', p.draft, ban('不要浴缸'))).toBeUndefined();
  });
  it('寫了房間名稱就只管那一間', () => {
    expect(find('ban-b', p.draft, ban('主臥不要電視'))).toBeUndefined();
    expect(find('ban-b', add('電視', 'tv'), ban('主臥不要電視'))!.targets).toEqual(['n1']);
  });
  it('看不懂的條件會請人確認，不會默默略過', () => {
    expect(find('banq-b', p.draft, ban('不要太暗'))!.status).toBe('manual');
    expect(find('banq-b', p.draft, ban('床頭上方不做櫃'))!.status).toBe('manual');
  });
  it('L 型走道每一段都檢查', () => {
    const L = (w: number) => ({ ...p, rooms: [{ id: 'h', name: '走道', kind: 'hall' as const, rects: [{ x: 0, y: 0, w: 400, d: 100 }, { x: 300, y: 100, w, d: 200 }] }] });
    expect(find('hall-h', { items: [], doors: [], sections: [] }, L(70))!.status).toBe('fail');
    expect(find('hall-h', { items: [], doors: [], sections: [] }, L(100))!.status).toBe('pass');
  });
  it('一條走道拆成兩塊來框，寬度不會被算成一半', () => {
    const q = { ...p, rooms: [{ id: 'h', name: '走道', kind: 'hall' as const, rects: [{ x: 0, y: 0, w: 400, d: 50 }, { x: 0, y: 50, w: 400, d: 50 }] }] };
    expect(find('hall-h', { items: [], doors: [], sections: [] }, q)!.detail).toContain('100');
  });
});
