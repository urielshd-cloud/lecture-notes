import { useEffect, useState, type ReactNode } from 'react';
import type { LectureStatus } from '../db/db';

/* ---------- ניתוב פשוט מבוסס hash (עובד גם ב-GitHub Pages וגם בתוך Capacitor) ---------- */
export function useRoute() {
  const [hash, setHash] = useState(() => location.hash.slice(1) || '/');
  useEffect(() => {
    const on = () => {
      setHash(location.hash.slice(1) || '/');
      window.scrollTo(0, 0);
    };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return hash;
}
export const go = (path: string) => {
  location.hash = path;
};

/* ---------- אייקונים ---------- */
const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
export const Icon = {
  mic: (c = 'w-6 h-6') => (
    <svg viewBox="0 0 24 24" className={c} {...P}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
  ),
  upload: (c = 'w-6 h-6') => (
    <svg viewBox="0 0 24 24" className={c} {...P}><path d="M12 15V4M7 9l5-5 5 5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" /></svg>
  ),
  settings: (c = 'w-6 h-6') => (
    <svg viewBox="0 0 24 24" className={c} {...P}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
  ),
  back: (c = 'w-6 h-6') => (
    <svg viewBox="0 0 24 24" className={c} {...P}><path d="M9 6l6 6-6 6" /></svg>
  ),
  plus: (c = 'w-5 h-5') => (
    <svg viewBox="0 0 24 24" className={c} {...P}><path d="M12 5v14M5 12h14" /></svg>
  ),
  folder: (c = 'w-6 h-6') => (
    <svg viewBox="0 0 24 24" className={c} {...P}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
  ),
  camera: (c = 'w-5 h-5') => (
    <svg viewBox="0 0 24 24" className={c} {...P}><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
  ),
  copy: (c = 'w-5 h-5') => (
    <svg viewBox="0 0 24 24" className={c} {...P}><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h8" /></svg>
  ),
  download: (c = 'w-5 h-5') => (
    <svg viewBox="0 0 24 24" className={c} {...P}><path d="M12 4v11M7 10l5 5 5-5M4 20h16" /></svg>
  ),
  trash: (c = 'w-5 h-5') => (
    <svg viewBox="0 0 24 24" className={c} {...P}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
  ),
  pause: (c = 'w-7 h-7') => (
    <svg viewBox="0 0 24 24" className={c} {...P}><path d="M9 5v14M15 5v14" /></svg>
  ),
  play: (c = 'w-7 h-7') => (
    <svg viewBox="0 0 24 24" className={c} fill="currentColor"><path d="M8 5l11 7-11 7z" /></svg>
  ),
  stop: (c = 'w-8 h-8') => (
    <svg viewBox="0 0 24 24" className={c} fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
  ),
  edit: (c = 'w-5 h-5') => (
    <svg viewBox="0 0 24 24" className={c} {...P}><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" /></svg>
  ),
  refresh: (c = 'w-5 h-5') => (
    <svg viewBox="0 0 24 24" className={c} {...P}><path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6" /></svg>
  ),
  key: (c = 'w-5 h-5') => (
    <svg viewBox="0 0 24 24" className={c} {...P}><circle cx="8" cy="15" r="4" /><path d="M11 12l9-9M17 6l3 3" /></svg>
  ),
};

/* ---------- סרגל עליון ---------- */
export function TopBar({ title, back, actions }: { title: ReactNode; back?: string; actions?: ReactNode }) {
  return (
    <header className="sticky top-0 z-20 bg-[#f4f6fb]/90 dark:bg-[#0e1424]/90 backdrop-blur border-b border-slate-200/70 dark:border-slate-800" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
      <div className="max-w-3xl mx-auto flex items-center gap-1 px-2 h-14">
        {back !== undefined && (
          <button className="btn-ghost px-2" aria-label="חזרה" onClick={() => (back ? go(back) : history.back())}>
            {Icon.back()}
          </button>
        )}
        <h1 className="flex-1 truncate text-lg font-bold px-2">{title}</h1>
        {actions}
      </div>
    </header>
  );
}

/* ---------- חלון קופץ ---------- */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={onClose} role="dialog" aria-modal="true" aria-label={title}>
      <div className="card w-full sm:max-w-md max-h-[90vh] overflow-y-auto rounded-b-none sm:rounded-2xl p-5" onClick={(e) => e.stopPropagation()} style={{ paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom))' }}>
        <div className="flex items-center mb-4">
          <h2 className="flex-1 text-lg font-bold">{title}</h2>
          <button className="btn-ghost px-3 min-h-[36px]" onClick={onClose} aria-label="סגירה">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ---------- הודעה קופצת קצרה ---------- */
let toastSetter: ((t: string) => void) | null = null;
export function toast(text: string) {
  toastSetter?.(text);
}
export function ToastHost() {
  const [text, setText] = useState('');
  useEffect(() => {
    toastSetter = setText;
    return () => void (toastSetter = null);
  }, []);
  useEffect(() => {
    if (!text) return;
    const t = setTimeout(() => setText(''), 2600);
    return () => clearTimeout(t);
  }, [text]);
  if (!text) return null;
  return (
    <div className="fixed bottom-6 inset-x-0 z-[60] flex justify-center pointer-events-none" role="status">
      <div className="bg-ink text-white rounded-full px-5 py-3 shadow-lg text-sm font-medium">{text}</div>
    </div>
  );
}

/* ---------- תג סטטוס ---------- */
export const STATUS_LABEL: Record<LectureStatus, string> = {
  recording: 'מקליט',
  pending: 'ממתין',
  preparing: 'מכין שמע',
  transcribing: 'מתמלל',
  summarizing: 'מסכם',
  done: 'הושלם',
  error: 'דורש טיפול',
};
const STATUS_STYLE: Record<LectureStatus, string> = {
  recording: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300',
  pending: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  preparing: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  transcribing: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  summarizing: 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300',
  done: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  error: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300',
};
export function StatusBadge({ status }: { status: LectureStatus }) {
  const busy = status === 'preparing' || status === 'transcribing' || status === 'summarizing';
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${STATUS_STYLE[status]}`}>
      {busy && <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />}
      {STATUS_LABEL[status]}
    </span>
  );
}

/** שלבי התהליך: ממתין → מתמלל → מסכם → הושלם */
export function StatusSteps({ status, failedAt }: { status: LectureStatus; failedAt?: LectureStatus }) {
  const steps: { key: LectureStatus[]; label: string }[] = [
    { key: ['pending'], label: 'ממתין' },
    { key: ['preparing', 'transcribing'], label: 'מתמלל' },
    { key: ['summarizing'], label: 'מסכם' },
    { key: ['done'], label: 'הושלם' },
  ];
  const cur = status === 'error' ? failedAt ?? 'pending' : status;
  const idx = steps.findIndex((s) => s.key.includes(cur));
  return (
    <ol className="flex items-center gap-1 text-xs font-semibold" aria-label="שלבי העיבוד">
      {steps.map((s, i) => {
        const done = i < idx || status === 'done';
        const active = i === idx && status !== 'done';
        const err = active && status === 'error';
        return (
          <li key={s.label} className="flex items-center gap-1 flex-1">
            <span
              className={`flex-1 text-center rounded-full py-1 ${
                err ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                : done ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                : active ? 'bg-brand-600 text-white'
                : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
              }`}
              aria-current={active ? 'step' : undefined}
            >
              {s.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function formatDate(ts: number) {
  return new Date(ts).toLocaleDateString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric', year: '2-digit' });
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast('הועתק');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    toast('הועתק');
  }
}
