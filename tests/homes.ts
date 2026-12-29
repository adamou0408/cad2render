// 虛構格局：測試用，跟任何真實住家無關
import type { Door, Project, Room, Side } from '../src/core/types';
import { blankProject } from '../src/core/demo';

type R4 = [number, number, number, number];
const T = 10;
interface Spec { name: string; w: number; d: number; brief?: string; inner: R4[]; windows: [...R4, number, boolean?][]; rooms: [string, Room['kind'], ...R4[]][]; doors: [string, R4, Side, boolean?][] }

function build(s: Spec): Project {
  const p = blankProject(s.name), wall = (r: R4, i: number) => ({ id: `w${i}`, x: r[0], y: r[1], w: r[2], d: r[3], isNew: false });
  p.brief.needs = s.brief ?? '';
  p.shell.walls = [[-T, -T, s.w + 2 * T, T], [-T, s.d, s.w + 2 * T, T], [-T, 0, T, s.d], [s.w, 0, T, s.d], ...s.inner].map((r, i) => wall(r as R4, i));
  p.shell.windows = s.windows.map(([x, y, w, d, sill, balcony], i) => ({ id: `v${i}`, x, y, w, d, sill, head: 210, ...(balcony ? { balcony: true } : {}) })) as Project['shell']['windows'];
  p.rooms = s.rooms.map(([name, kind, ...rects], i) => ({ id: `r${i}`, name, kind, rects: rects.map(([x, y, w, d]) => ({ x, y, w, d })) }));
  p.draft.doors = s.doors.map(([room, [x, y, w, d], swing, entrance], i): Door => ({ id: `d${i}`, name: entrance ? '大門' : `${room}門`, x, y, w, d, room: p.rooms.find(r => r.name === room)!.id, swing, hinge: 'start', type: 'swing', ...(entrance ? { entrance: true } : {}) }) as Door);
  return p;
}

/** 方正三房兩衛，走道在中間 */
export const threeBed = () => build({
  name: '三房兩衛', w: 1100, d: 800, brief: '一家四口，兩個小孩，媽媽在家工作',
  inner: [[600, 0, T, 350], [600, 450, T, 350], [610, 350, 490, T], [610, 450, 490, T], [850, 0, T, 350], [830, 460, T, 340], [840, 640, 260, T]],
  windows: [[150, 800, 300, T, 0, true], [660, -T, 120, T, 90], [920, -T, 120, T, 90], [650, 800, 120, T, 90], [1100, 700, T, 60, 120], [1100, 520, T, 60, 120]],
  rooms: [['客廳', 'living', [0, 400, 600, 400]], ['餐廚', 'kitchen', [0, 0, 600, 400]], ['走道', 'hall', [600, 360, 500, 90]], ['次臥', 'bedroom', [610, 0, 240, 350]], ['主臥', 'bedroom', [860, 0, 240, 350]], ['小孩房', 'bedroom', [610, 460, 220, 340]], ['主浴', 'bath', [840, 460, 260, 180]], ['客浴', 'bath', [840, 650, 260, 150]]],
  doors: [['餐廚', [-T, 180, T, 100], 'w', true], ['次臥', [620, 350, 85, T], 'n'], ['主臥', [870, 350, 85, T], 'n'], ['小孩房', [620, 450, 85, T], 's'], ['主浴', [850, 450, 75, T], 's'], ['客浴', [830, 700, T, 75], 'e']],
});

/** 小套房：一個大空間加一間浴室 */
export const studio = () => build({
  name: '一房小宅', w: 640, d: 520, brief: '一個人住，要書桌',
  inner: [[330, 0, T, 300], [330, 300, 310, T], [160, 350, T, 170], [0, 350, 170, T]],
  windows: [[400, -T, 160, T, 90], [60, -T, 160, T, 90]],
  rooms: [['客餐廚', 'living', [0, 0, 330, 350], [330, 310, 310, 40], [170, 350, 470, 170]], ['臥室', 'bedroom', [340, 0, 300, 300]], ['浴室', 'bath', [0, 360, 160, 160]]],
  doors: [['客餐廚', [640, 400, T, 95], 'e', true], ['臥室', [350, 300, 85, T], 'n'], ['浴室', [160, 370, T, 75], 'w']],
});

/** L 型格局，廚房獨立、L 型走道 */
export const lShape = () => build({
  name: 'L 型兩房', w: 900, d: 900, brief: '兩個人，愛看書書很多',
  inner: [[450, 0, T, 450], [450, 450, 450, T], [450, 560, T, 340], [0, 560, 200, T], [300, 560, 150, T], [560, 460, T, 440], [560, 610, 340, T]],
  windows: [[100, -T, 240, T, 0, true], [550, -T, 200, T, 90], [900, 700, T, 140, 90], [80, 900, 120, T, 105]],
  rooms: [['客餐廳', 'living', [0, 0, 450, 560]], ['廚房', 'kitchen', [0, 570, 450, 330]], ['主臥', 'bedroom', [460, 0, 440, 450]], ['次臥', 'bedroom', [570, 620, 330, 280]], ['走道', 'hall', [450, 460, 110, 100], [460, 560, 100, 340]], ['浴室', 'bath', [570, 460, 330, 150]]],
  doors: [['客餐廳', [-T, 420, T, 100], 'w', true], ['廚房', [200, 560, 100, T], 's'], ['主臥', [470, 450, 85, T], 'n'], ['次臥', [560, 640, T, 85], 'e'], ['浴室', [560, 470, T, 75], 'w']],
});
