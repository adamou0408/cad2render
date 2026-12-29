import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

export const Section = ({ title, hint, action, children }: { title: string; hint?: string; action?: ComponentChildren; children: ComponentChildren }) => (
  <section class="sec"><header><div><h2>{title}</h2>{hint && <p class="hint">{hint}</p>}</div>{action}</header>{children}</section>
);

export function Field({ label, value, onChange, type = 'text', unit, area, placeholder }: { label: string; value: string | number; onChange: (v: string) => void; type?: 'text' | 'number'; unit?: string; area?: boolean; placeholder?: string }) {
  const [v, set] = useState(String(value)), focus = useRef(false);
  useEffect(() => { if (!focus.current) set(String(value)); }, [value]);
  const done = () => { focus.current = false; if (v !== String(value)) onChange(v); };
  const at = { value: v, placeholder, onFocus: () => { focus.current = true; }, onInput: (e: Event) => set((e.target as HTMLInputElement).value), onBlur: done };
  return <label class="field"><span>{label}</span>{area ? <textarea rows={3} {...at} /> : <span class="in"><input type="text" inputMode={type === 'number' ? 'decimal' : undefined} {...at} onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter') (e.target as HTMLElement).blur(); }} />{unit && <em>{unit}</em>}</span>}</label>;
}

export function Tabs<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return <div class="tabs" role="group" aria-label={label}>{options.map(([k, t]) => <button key={k} type="button" aria-pressed={k === value} onClick={() => onChange(k)}>{t}</button>)}</div>;
}

export function Sheet({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ComponentChildren; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; d.showModal(); return () => d.close(); }, []);
  return <dialog ref={ref} class={wide ? 'sheet wide' : 'sheet'} onCancel={(e: Event) => { e.preventDefault(); onClose(); }} onClick={(e: MouseEvent) => { if (e.target === ref.current) onClose(); }}>
    <div class="sheet-in"><header><h2>{title}</h2><button type="button" class="ghost" onClick={onClose}>關閉</button></header><div class="sheet-body">{children}</div></div>
  </dialog>;
}

/** 需要再按一次才會動作的按鈕 */
export function Confirm({ children, ask, onYes }: { children: ComponentChildren; ask: string; onYes: () => void }) {
  const [on, set] = useState(false);
  useEffect(() => { if (!on) return; const t = setTimeout(() => set(false), 4000); return () => clearTimeout(t); }, [on]);
  return <button type="button" class={on ? 'danger' : 'ghost'} onClick={() => { if (on) { set(false); onYes(); } else set(true); }}>{on ? ask : children}</button>;
}

export function Blob2({ blob, alt }: { blob: Blob; alt: string }) {
  const [u, set] = useState('');
  useEffect(() => { const x = URL.createObjectURL(blob); set(x); return () => URL.revokeObjectURL(x); }, [blob]);
  return u ? <img src={u} alt={alt} /> : null;
}

export const Pick = ({ label, onPick, multiple, primary }: { label: string; onPick: (f: File[]) => void; multiple?: boolean; primary?: boolean }) => (
  <label class={primary ? 'btn primary' : 'btn'}>{label}<input type="file" accept="image/*" multiple={multiple} onChange={(e: Event) => { const t = e.target as HTMLInputElement; const f = [...(t.files ?? [])]; t.value = ''; if (f.length) onPick(f); }} /></label>
);

export const err = (e: unknown) => (e as Error)?.message || '出了點問題，請再試一次';
