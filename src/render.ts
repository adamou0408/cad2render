/** SVG → PNG、並排比較、導覽影片 */
export const loadImage = (src: string) => new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('圖片讀不出來')); i.src = src; });

export async function blobImage(b: Blob) { const u = URL.createObjectURL(b); try { return await loadImage(u); } finally { setTimeout(() => URL.revokeObjectURL(u), 5000); } }

const toBlob = (c: HTMLCanvasElement, type = 'image/png', q?: number) => new Promise<Blob>((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('圖片太大，這台裝置轉不出來'))), type, q));
const canvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')!] as const; };
const FONT = '"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif';

export async function svgToPng(svg: string, w: number, h: number, scale = 2): Promise<Blob> {
  const sized = svg.replace('<svg ', `<svg width="${w * scale}" height="${h * scale}" `);
  const img = await loadImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sized));
  const [c, g] = canvas(w * scale, h * scale);
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  return toBlob(c);
}

export async function shrink(b: Blob, max = 1600): Promise<{ blob: Blob; w: number; h: number }> {
  const i = await blobImage(b), k = Math.min(1, max / Math.max(i.naturalWidth, i.naturalHeight));
  const w = Math.round(i.naturalWidth * k), h = Math.round(i.naturalHeight * k), [c, g] = canvas(w, h);
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(i, 0, 0, w, h);
  return { blob: await toBlob(c, 'image/jpeg', 0.88), w, h };
}

/** 讀成灰階，給自動描圖對線用 */
export async function grayOf(b: Blob): Promise<{ w: number; h: number; data: Uint8Array }> {
  const i = await blobImage(b), w = i.naturalWidth, h = i.naturalHeight, [, g] = canvas(w, h);
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(i, 0, 0);
  const d = g.getImageData(0, 0, w, h).data, data = new Uint8Array(w * h);
  for (let k = 0; k < data.length; k++) data[k] = (d[k * 4] * 299 + d[k * 4 + 1] * 587 + d[k * 4 + 2] * 114) / 1000;
  return { w, h, data };
}

/** 裁掉四周的黑邊 */
function trimBlack(i: HTMLImageElement) {
  const w = i.naturalWidth, h = i.naturalHeight, k = 200 / Math.max(w, h), [c, g] = canvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
  g.drawImage(i, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height).data, dark = (x: number, y: number) => { const o = (y * c.width + x) * 4; return d[o] + d[o + 1] + d[o + 2] < 36; };
  const row = (y: number) => { for (let x = 0; x < c.width; x++) if (!dark(x, y)) return false; return true; }, col = (x: number) => { for (let y = 0; y < c.height; y++) if (!dark(x, y)) return false; return true; };
  let t = 0, b = c.height - 1, l = 0, r = c.width - 1;
  while (t < b && row(t)) t++; while (b > t && row(b)) b--; while (l < r && col(l)) l++; while (r > l && col(r)) r--;
  if ((r - l) * (b - t) < c.width * c.height * 0.2) return { x: 0, y: 0, w, h };
  return { x: l / k, y: t / k, w: (r - l + 1) / k, h: (b - t + 1) / k };
}

export async function sideBySide(items: { title: string; blob: Blob }[], conclusion: string): Promise<Blob> {
  const imgs = await Promise.all(items.map(i => blobImage(i.blob))), H = 900, pad = 32, head = 76;
  const ws = imgs.map(i => Math.round((i.naturalWidth / i.naturalHeight) * H)), W = ws.reduce((s, w) => s + w, 0) + pad * (items.length + 1);
  const [c, g] = canvas(W, H + head + pad + (conclusion ? 90 : 0));
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.textBaseline = 'middle';
  let x = pad;
  imgs.forEach((i, k) => { g.fillStyle = '#1f2a2e'; g.font = `700 34px ${FONT}`; g.fillText(items[k].title, x, head / 2, ws[k]); g.drawImage(i, x, head, ws[k], H); x += ws[k] + pad; });
  if (conclusion) { g.font = `400 30px ${FONT}`; g.fillText(conclusion, pad, H + head + 60, W - pad * 2); }
  return toBlob(c);
}

export interface Clip { blob: Blob; title: string; sub: string }
export const videoType = () => (typeof MediaRecorder === 'undefined' ? '' : ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1.4d0028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)) ?? '');

/** 1080×1920、每段 4.5 秒、緩慢放大 1.00→1.06、段間 0.5 秒白場。即時錄製，影片多長就錄多久。 */
export async function tourVideo(clips: Clip[], project: string, onProgress: (k: number) => void, signal: AbortSignal): Promise<Blob> {
  const type = videoType(); if (!type) throw new Error('這個瀏覽器不能錄影片');
  const W = 1080, HH = 1920, SEC = 4.5, FADE = 0.5, [c, g] = canvas(W, HH);
  const src = await Promise.all(clips.map(async k => { const i = await blobImage(k.blob); return { i, r: trimBlack(i) }; }));
  const draw = (t: number) => {
    const n = Math.min(clips.length - 1, Math.floor(t / SEC)), u = Math.min(1, (t - n * SEC) / SEC), { i, r } = src[n];
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, HH);
    const k = Math.max(W / r.w, HH / r.h) * (1 + 0.06 * u), w = r.w * k, h = r.h * k;
    g.drawImage(i, r.x, r.y, r.w, r.h, (W - w) / 2, (HH - h) / 2, w, h);
    g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(0, 1590, W, HH - 1590);
    g.fillStyle = '#fff'; g.textBaseline = 'top'; g.font = `700 80px ${FONT}`; g.fillText(clips[n].title, 70, 1650, W - 140); g.font = `400 42px ${FONT}`; g.fillText(clips[n].sub, 70, 1764, W - 140);
    if (n === 0) { g.font = `700 46px ${FONT}`; g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 12; g.fillText(project, 70, 80, W - 140); g.shadowBlur = 0; }
    const s = t - n * SEC, a = Math.max(0, 1 - s / (FADE / 2), 1 - (SEC - s) / (FADE / 2));
    if (a > 0) { g.fillStyle = `rgba(255,255,255,${Math.min(1, a)})`; g.fillRect(0, 0, W, HH); }
  };
  draw(0);
  const rec = new MediaRecorder(c.captureStream(30), { mimeType: type, videoBitsPerSecond: 9_000_000 }), parts: Blob[] = [];
  rec.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
  const done = new Promise<void>((res, rej) => { rec.onstop = () => res(); rec.onerror = () => rej(new Error('錄影中斷')); });
  rec.start(500);
  const total = clips.length * SEC, t0 = performance.now();
  await new Promise<void>(res => {
    const step = () => { const t = (performance.now() - t0) / 1000; if (t >= total || signal.aborted) return res(); draw(t); onProgress(t / total); requestAnimationFrame(step); };
    step();
  });
  rec.stop(); await done;
  if (signal.aborted) throw new Error('已取消');
  return new Blob(parts, { type: type.split(';')[0] });
}
