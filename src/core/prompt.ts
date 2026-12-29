import type { Layout, Project } from './types';
import { bounds, round, sizeLabel, today } from './geometry';
import { describeRoom, type View } from './views';

export const LIGHTS = { day: '白天自然光，4500K，明亮柔和', evening: '傍晚斜光加室內 3000K 間接光', night: '夜晚，只開 3000K 間接照明與檯燈' } as const;
export type Light = keyof typeof LIGHTS;

const ANCHOR = '完全照第二張的角度、格局和家具位置，畫成照片級寫實室內效果圖，不要新增或移動家具。';

/** 參考圖是 3:2 橫式，場景的視角是垂直角度的 1/0.8 */
const hfov = (f: number) => Math.round((Math.atan(Math.tan((f * 0.8 * Math.PI) / 360) * 1.5) * 360) / Math.PI);

const compass = (dx: number, dz: number) => {
  const a = (Math.atan2(dx, -dz) * 180) / Math.PI;
  return ['北', '東北', '東', '東南', '南', '西南', '西', '西北'][Math.round(((a + 360) % 360) / 45) % 8];
};

/** 交給 Gemini 等生圖工具的整段文字。第一張附乾淨風平面圖，第二張附 3D 截圖。 */
export function scenePrompt(p: Project, layout: Layout, v: View, light: Light, space: string): string {
  const s = describeRoom(p, layout, v), side = (name: string, l: string[]) => (l.length ? `${name}：${l.join('；')}。` : '');
  const cut = v.cut ? '這是剖切視角：靠鏡頭的牆拿掉，從高處斜看整個房間，牆切面保持白色。' : `鏡頭高度 ${Math.round(v.pos[1] * 100)} 公分（人眼高度），水平視角約 ${hfov(v.fov)} 度，垂直線保持垂直。`;
  const room = p.rooms.find(r => r.id === v.room), q = room && bounds(room.rects);
  return [
    '附圖兩張：第一張是標好尺寸的平面圖，第二張是 3D 模型的視角。',
    ANCHOR,
    '',
    `空間：${space}${q ? `，約 ${round(q.w)}×${round(q.d)} 公分` : ''}，樓高 ${p.shell.height} 公分。`,
    `鏡頭：從${compass(v.pos[0] - v.target[0], v.pos[2] - v.target[2])}側往${compass(v.target[0] - v.pos[0], v.target[2] - v.pos[2])}看。${cut}`,
    side('畫面左側', s.left), side('畫面中間', s.mid), side('畫面右側', s.right),
    '數量、高度與靠牆位置照上面列的，沒列到的家具不要畫。',
    '',
    `風格：${p.brief.style || '簡潔自然'}。`,
    '材質：木地板淺橡木直紋；櫃體橡木貼皮；牆面與天花板白色水泥漆；布面淺灰到深灰。',
    ...(p.specs.length ? [`已定案規格：${p.specs.join('')}`] : []),
    `光線：${LIGHTS[light]}。`,
    '不要出現文字、尺寸線、人物、浮水印。',
  ].filter((x, i, a) => x || a[i - 1]).join('\n');
}

export const fixPrompt = (issues: string[], space: string) =>
  [`請修改剛剛這張${space}的圖，只改下面幾點，其他都不要動：`, ...issues.map((x, i) => `${i + 1}. ${x}`), '角度、格局、其他家具的位置與顏色全部保持不變。'].join('\n');

/** 檔名：{兩位數編號}[A|B|C]-{空間名稱}[-{方案}].png */
export const shotFile = (no: number, space: string, label = '') => `${String(no).padStart(2, '0')}${/^[A-C]$/.test(label) ? label : ''}-${safe(space)}${label && !/^[A-C]$/.test(label) ? `-${safe(label)}` : ''}.png`;
export const safe = (s: string) => s.replace(/[\\/:*?"<>|\s]+/g, '');

/** 工班、廠商看的文字說明 */
export function handoffText(p: Project, layout: Layout, versionNo: number, costs: string[], budget: string[]): string {
  const li = (l: string[]) => (l.length ? l.map(x => `- ${x}`).join('\n') : '- 無');
  const cab = layout.items.filter(i => i.kind === 'cabinet').map(i => `${i.name}：${sizeLabel(i)}（寬×深），FL+${round(i.z)} 到 FL+${round(i.top)}${i.toCeiling ? '（到頂）' : ''}${i.note ? `；${i.note}` : ''}`);
  const out = layout.sections.filter(s => s.outlet !== undefined).map(s => `${layout.items.find(i => i.id === s.cabinet)?.name ?? ''} ${s.use}：插座 FL+${s.outlet}`);
  return `# ${p.brief.name} 施工溝通包 v${versionNo}

日期 ${today()}，單位公分，高度以完成面（FL）為 0。${p.shell.estimated ? '\n\n**平面尺寸由圖片推估，誤差約 ±10%，下料前一定要現場丈量。**' : '\n\n下料前以現場丈量為準。'}

## 不能動的部分
${li(p.constraints.filter(c => c.active && c.type === 'locked').map(c => c.subject))}

## 櫃體
${li(cab)}

## 櫃內插座
${li(out)}

## 材料表
${p.materials?.length ? ['| 位置 | 項目 | 規格 | 依據 |', '|---|---|---|---|', ...p.materials.map(m => `| ${[m.place, m.name, m.spec, m.source].map(x => x.replace(/\|/g, '／')).join(' | ')} |`)].join('\n') : '- 還沒登錄'}

## 已定案規格
${li(p.specs)}

## 建商附贈
${li(p.gifts.map(g => `${g.name}${g.detail ? `：${g.detail}` : ''}${g.due ? `（${g.due}）` : ''}`))}

## 這一版的代價與待確認
${li(costs)}

## 預算區間
${li(budget)}

${p.mep?.length ? '機電疊圖標的是建商原本的點位。新增的插座、燈具、冷氣位置還沒設計，需要另外繪製。' : '水電、燈具、空調配置圖不在這一包裡，需要另外繪製。'}
`;
}
