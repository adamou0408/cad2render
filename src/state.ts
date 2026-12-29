import { useEffect, useReducer } from 'preact/hooks';
import type { Layout, Project } from './core/types';
import { clone } from './core/geometry';
import { demoProject, seedImages } from './core/demo';
import { images, openAi, openStore, type Ai, type Store } from './platform';

export type SaveState = 'loading' | 'saved' | 'dirty' | 'saving' | 'conflict' | 'error';

/** 全域狀態：一份目前案子、復原堆疊、自動儲存 */
class App {
  projects: Project[] = [];
  p: Project = demoProject();
  save: SaveState = 'loading';
  saveNote = '';
  store: Store | null = null;
  ai: Ai | null = null;
  aiReady = false;
  toast = '';
  selected: string | null = null;
  private undoStack: { p: Project; tag: string; at: number }[] = [];
  private known = new Map<string, string>();
  private subs = new Set<() => void>();
  private timer = 0;
  private toastTimer = 0;
  private busy = false;

  sub(f: () => void) { this.subs.add(f); return () => { this.subs.delete(f); }; }
  emit() { this.subs.forEach(f => f()); }

  async start() {
    seedImages().forEach(([k, u]) => images.seed(k, u));
    void openAi().then(a => { this.ai = a; this.aiReady = true; this.emit(); });
    this.store = await openStore();
    await this.reload();
  }

  async reload() {
    this.save = 'loading'; this.emit();
    try {
      const list = await this.store!.load();
      this.known = new Map(list.map(p => [p.id, p.updatedAt]));
      this.projects = list;
      const want = list.find(p => p.id === this.p.id) ?? [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      if (want) this.p = want; else this.projects = [this.p];
      if (!this.projects.some(p => p.id === 'demo-home')) this.projects.push(demoProject());
      this.undoStack = []; this.save = 'saved'; this.saveNote = '';
    } catch (e) { this.save = 'error'; this.saveNote = `讀不到之前的資料：${(e as Error).message}。先不要修改，按「重新讀取」。`; }
    this.emit();
  }

  /** 修改案子。同一個 tag 連續觸發（例如連按微調）合併成一步復原。 */
  update(f: (p: Project) => void, tag = '') {
    if (this.save === 'loading' || (this.save === 'error' && !this.known.size && this.saveNote.startsWith('讀不到'))) { this.say('資料還沒讀完，先等一下'); return; }
    const last = this.undoStack[this.undoStack.length - 1], now = Date.now();
    if (!(tag && last?.tag === tag && now - last.at < 1500)) this.undoStack.push({ p: this.p, tag, at: now }); else last.at = now;
    if (this.undoStack.length > 60) this.undoStack.shift();
    const next = clone(this.p); f(next); this.commit(next);
  }
  layout(f: (l: Layout) => void, tag = '') { this.update(p => f(p.draft), tag); }
  get canUndo() { return this.undoStack.length > 0; }
  undo() { const u = this.undoStack.pop(); if (u) this.commit(clone(u.p)); }

  private commit(next: Project) {
    next.updatedAt = new Date().toISOString();
    this.p = next;
    this.projects = this.projects.some(x => x.id === next.id) ? this.projects.map(x => (x.id === next.id ? next : x)) : [...this.projects, next];
    if (this.selected && !next.draft.items.some(i => i.id === this.selected) && !next.draft.doors.some(d => d.id === this.selected)) this.selected = null;
    if (this.save !== 'conflict') this.save = 'dirty';
    this.emit(); this.queue();
  }

  private queue() { clearTimeout(this.timer); this.timer = window.setTimeout(() => void this.flush(), 900); }
  async flush(force = false) {
    if (this.busy) { this.queue(); return; }
    if (this.save === 'conflict' && !force) return;
    if (this.save === 'saved' || !this.store) return;
    this.busy = true; this.save = 'saving'; this.emit();
    const p = this.p;
    try {
      let r = await this.store.save(p, this.known.get(p.id) ?? '');
      if (r === 'conflict' && force) { const l = await this.store.load(); const cur = l.find(x => x.id === p.id); r = await this.store.save(p, cur?.updatedAt ?? ''); }
      if (r === 'conflict') { this.save = 'conflict'; this.saveNote = '這個案子在別的裝置改過了。'; }
      else { this.known.set(p.id, p.updatedAt); this.save = this.p === p ? 'saved' : 'dirty'; this.saveNote = ''; if (this.save === 'dirty') this.queue(); }
    } catch (e) { this.save = 'error'; this.saveNote = `沒有存成功：${(e as Error).message || '連線有問題'}。畫面上的修改還在。`; }
    this.busy = false; this.emit();
  }

  async open(id: string) {
    await this.flush();
    if (this.save !== 'saved') { this.say('目前的案子還沒存好，先處理上面的提示'); return; }
    const q = this.projects.find(x => x.id === id); if (!q) return;
    this.p = q; this.undoStack = []; this.selected = null; this.emit();
  }
  async add(p: Project) { await this.flush(); this.undoStack = []; this.selected = null; this.commit(p); }
  async remove(id: string) {
    const q = this.projects.find(x => x.id === id); if (!q || !this.store) return;
    clearTimeout(this.timer);
    await this.store.remove(q); this.known.delete(id);
    this.projects = this.projects.filter(x => x.id !== id);
    if (!this.projects.length) this.projects = [demoProject()];
    if (this.p.id === id) { this.p = this.projects[0]; this.undoStack = []; this.save = 'saved'; }
    this.emit();
  }

  select(id: string | null) { this.selected = id; this.emit(); }
  say(t: string) { this.toast = t; clearTimeout(this.toastTimer); this.toastTimer = window.setTimeout(() => { this.toast = ''; this.emit(); }, 3600); this.emit(); }
}

export const app = new App();
export function useApp() { const [, f] = useReducer((n: number) => n + 1, 0); useEffect(() => { const go = () => f(undefined as never), off = app.sub(go); go(); return off; }, []); return app; }

/** 目前畫面上的圖要掛哪一版：草稿和存檔不同時標「草稿」 */
export function versionLabel(p: Project) {
  const v = p.versions.find(x => x.no === p.baseNo);
  const same = !!v && JSON.stringify(v.layout) === JSON.stringify(p.draft);
  return { no: p.baseNo, dirty: !same, text: v ? (same ? `v${v.no}` : `v${v.no} 之後的草稿`) : '草稿', file: v ? (same ? `v${v.no}` : `v${v.no}draft`) : 'draft' };
}
