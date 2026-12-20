import { useLiveQuery } from 'dexie-react-hooks';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { db, deleteLecture, type AudioPart, type Lecture } from '../db/db';
import { fmt } from '../services/audio/audioPrep';
import { buildSummaryPrompt } from '../services/ai/providers';
import { markdownToText, saveFile, summaryMarkdown, transcriptText } from '../services/exporter';
import { cancelProcessing, isProcessing, processLecture } from '../services/pipeline';
import { getSettings, hasTranscribeKey } from '../services/settings';
import { InlineMath, Markdown } from '../components/Markdown';
import { copyText, formatDate, go, Icon, Sheet, StatusSteps, TopBar, toast } from '../components/ui';

type Tab = 'summary' | 'transcript' | 'images';

/** כתובות זמניות לקבצים — נוצרות ומשוחררות בתוך effect (בטוח גם ב-StrictMode) */
function useObjectUrls(blobs: Blob[]) {
  const [urls, setUrls] = useState<string[]>([]);
  const key = blobs.map((b) => `${b.size}:${b.type}`).join('|');
  useEffect(() => {
    const u = blobs.map((b) => URL.createObjectURL(b));
    setUrls(u);
    return () => u.forEach((x) => URL.revokeObjectURL(x));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, blobs.length]);
  return urls;
}

export function LecturePage({ id }: { id: number }) {
  const lecture = useLiveQuery(() => db.lectures.get(id), [id]);
  const course = useLiveQuery(() => (lecture ? db.courses.get(lecture.courseId) : undefined), [lecture?.courseId]);
  const courses = useLiveQuery(() => db.courses.toArray(), []) ?? [];
  const audio = useLiveQuery(() => db.audio.where('lectureId').equals(id).sortBy('index'), [id]) ?? [];
  const images = useLiveQuery(() => db.images.where('lectureId').equals(id).sortBy('createdAt'), [id]) ?? [];
  const [tab, setTab] = useState<Tab>('summary');
  const [editOpen, setEditOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const player = useRef<PlayerHandle>(null);

  if (lecture === undefined) return null;
  if (!lecture) return <TopBar title="השיעור לא נמצא" back="/" />;

  const busy = ['preparing', 'transcribing', 'summarizing'].includes(lecture.status);
  const courseName = course?.name ?? '';

  return (
    <>
      <TopBar
        title={lecture.title}
        back={`/course/${lecture.courseId}`}
        actions={
          <>
            <button className="btn-ghost px-2" aria-label="עריכת פרטי השיעור" onClick={() => setEditOpen(true)}>{Icon.edit()}</button>
            <button className="btn-ghost px-2 text-xl" aria-label="פעולות נוספות" onClick={() => setMenuOpen(true)}>⋮</button>
          </>
        }
      />
      <main className="max-w-3xl mx-auto px-4 pb-24">
        <p className="mt-3 text-sm text-ink-soft dark:text-slate-400">
          <span className="font-semibold" style={{ color: course?.color }}>{courseName}</span> · {formatDate(lecture.createdAt)}
          {lecture.durationSec ? ` · ${fmt(lecture.durationSec)}` : ''}
          {lecture.source === 'upload' ? ' · מקובץ' : ''}
        </p>

        {lecture.status !== 'done' && <ProcessCard lecture={lecture} busy={busy} />}

        {audio.length > 0 && <AudioPlayer ref={player} parts={audio} />}

        <div role="tablist" aria-label="תצוגת השיעור" className="sticky top-14 z-10 mt-5 grid grid-cols-3 gap-1 p-1 rounded-2xl bg-slate-200/70 dark:bg-slate-800 backdrop-blur">
          {([
            ['summary', 'סיכום'],
            ['transcript', 'תמלול'],
            ['images', `תמונות${images.length ? ` (${images.length})` : ''}`],
          ] as [Tab, string][]).map(([k, label]) => (
            <button
              key={k}
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={`min-h-[40px] rounded-xl text-sm font-bold transition ${tab === k ? 'bg-white dark:bg-slate-900 shadow text-brand-700 dark:text-white' : 'text-ink-soft dark:text-slate-300'}`}
            >
              {label}
            </button>
          ))}
        </div>

        <section className="mt-4" role="tabpanel">
          {tab === 'summary' && <SummaryTab lecture={lecture} courseName={courseName} images={images.map((i) => i.blob)} />}
          {tab === 'transcript' && <TranscriptTab lecture={lecture} onSeek={(t) => player.current?.seek(t)} />}
          {tab === 'images' && <ImagesTab lectureId={id} images={images} />}
        </section>
      </main>

      <EditLectureSheet open={editOpen} onClose={() => setEditOpen(false)} lecture={lecture} courses={courses} />
      <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} title="פעולות">
        <div className="grid gap-2">
          {lecture.transcript?.length ? (
            <button className="btn-soft justify-start" disabled={busy} onClick={() => { setMenuOpen(false); void processLecture(id, { from: 'summary' }); }}>
              {Icon.refresh()} סכם מחדש (בלי לתמלל שוב)
            </button>
          ) : null}
          <button className="btn-soft justify-start" disabled={busy || !audio.length} onClick={() => {
            if (!confirm('לתמלל ולסכם מחדש מההתחלה? התמלול הנוכחי יוחלף.')) return;
            setMenuOpen(false);
            void processLecture(id, { from: 'start' });
          }}>
            {Icon.refresh()} תמלל וסכם מחדש מההתחלה
          </button>
          {audio.map((a) => (
            <button key={a.id} className="btn-soft justify-start" onClick={() => saveFile(a.fileName ?? `${lecture.title}${audio.length > 1 ? `-חלק${a.index + 1}` : ''}.${extOf(a.mimeType)}`, a.blob)}>
              {Icon.download()} הורדת ההקלטה{audio.length > 1 ? ` (חלק ${a.index + 1})` : ''}
            </button>
          ))}
          <button
            className="btn-ghost justify-start text-red-600"
            onClick={async () => {
              if (!confirm(`למחוק את "${lecture.title}" כולל ההקלטה, התמלול והסיכום? אי אפשר לבטל.`)) return;
              cancelProcessing(id);
              await deleteLecture(id);
              go(`/course/${lecture.courseId}`);
            }}
          >
            {Icon.trash()} מחיקת השיעור
          </button>
        </div>
      </Sheet>
    </>
  );
}

function extOf(mime: string) {
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mpeg')) return 'mp3';
  if (mime.includes('wav')) return 'wav';
  if (mime === 'audio/aac') return 'aac';
  return 'm4a';
}

/* ---------- כרטיס התקדמות העיבוד ---------- */
function ProcessCard({ lecture, busy }: { lecture: Lecture; busy: boolean }) {
  const id = lecture.id!;
  const noKey = !hasTranscribeKey(getSettings()) && !(lecture.transcript?.length);
  const pct = lecture.progress ? Math.round((lecture.progress.done / Math.max(1, lecture.progress.total)) * 100) : null;
  return (
    <div className="card p-4 mt-4 space-y-3" aria-live="polite">
      <StatusSteps status={lecture.status} failedAt={lecture.failedAt} />
      {lecture.progressText && <p className="text-sm font-medium">{lecture.progressText}</p>}
      {busy && (
        <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
          <div className={`h-full bg-brand-500 transition-all ${pct == null ? 'w-1/3 animate-pulse' : ''}`} style={pct != null ? { width: `${Math.max(4, pct)}%` } : undefined} />
        </div>
      )}
      {lecture.status === 'error' && lecture.error && <p className="text-sm text-red-700 dark:text-red-300" role="alert">{lecture.error}</p>}
      {noKey && !busy && (
        <p className="text-sm">
          כדי לתמלל צריך מפתח Gemini חינמי. <button className="underline font-semibold text-brand-700 dark:text-brand-100" onClick={() => go('/settings')}>להגדרות</button>
        </p>
      )}
      <div className="flex gap-2 flex-wrap">
        {lecture.status === 'pending' && !isProcessing(id) && (
          <button className="btn-primary flex-1" disabled={noKey} onClick={() => processLecture(id)}>תמלל וסכם</button>
        )}
        {lecture.status === 'error' && (
          <button className="btn-primary flex-1" onClick={() => processLecture(id, lecture.failedAt === 'summarizing' ? { from: 'summary' } : {})}>
            {Icon.refresh()} המשך עיבוד
          </button>
        )}
        {busy && isProcessing(id) && (
          <button className="btn-ghost" onClick={() => cancelProcessing(id)}>עצור עיבוד</button>
        )}
        {busy && !isProcessing(id) && (
          <button className="btn-primary flex-1" onClick={() => processLecture(id)}>המשך עיבוד</button>
        )}
      </div>
      {busy && <p className="text-xs text-ink-soft dark:text-slate-400">אפשר לעבור למסכים אחרים. אם תסגור את האפליקציה, העיבוד ימשיך מאותה נקודה בפעם הבאה.</p>}
    </div>
  );
}

/* ---------- נגן: מחבר כמה חלקי הקלטה לציר זמן אחד ---------- */
interface PlayerHandle {
  seek: (sec: number) => void;
}
const AudioPlayer = forwardRef<PlayerHandle, { parts: AudioPart[] }>(function AudioPlayer({ parts }, ref) {
  const [idx, setIdx] = useState(0);
  const el = useRef<HTMLAudioElement>(null);
  const pendingSeek = useRef<number | null>(null);
  const urls = useObjectUrls(parts.map((p) => p.blob));
  const offsets = useMemo(() => {
    let o = 0;
    return parts.map((p) => {
      const v = o;
      o += p.durationSec || 0;
      return v;
    });
  }, [parts]);

  useImperativeHandle(ref, () => ({
    seek(sec: number) {
      let i = 0;
      for (let k = 0; k < offsets.length; k++) if (sec >= offsets[k]) i = k;
      const local = sec - offsets[i];
      if (i !== idx) {
        pendingSeek.current = local;
        setIdx(i);
      } else if (el.current) {
        el.current.currentTime = local;
        void el.current.play().catch(() => undefined);
      }
      el.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    },
  }));

  return (
    <div className="card p-3 mt-4">
      {parts.length > 1 && (
        <div className="flex gap-1 overflow-x-auto mb-2">
          {parts.map((p, i) => (
            <button key={p.id} onClick={() => setIdx(i)} className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${i === idx ? 'bg-brand-600 text-white' : 'bg-slate-100 dark:bg-slate-800'}`}>
              חלק {i + 1}
            </button>
          ))}
        </div>
      )}
      <audio
        ref={el}
        src={urls[idx]}
        controls
        preload="metadata"
        className="w-full"
        onLoadedMetadata={() => {
          if (pendingSeek.current != null && el.current) {
            el.current.currentTime = pendingSeek.current;
            pendingSeek.current = null;
            void el.current.play().catch(() => undefined);
          }
        }}
        onEnded={() => idx < parts.length - 1 && setIdx(idx + 1)}
      />
    </div>
  );
});

/* ---------- לשונית סיכום ---------- */
function SummaryTab({ lecture, courseName, images }: { lecture: Lecture; courseName: string; images: Blob[] }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [manual, setManual] = useState('');
  const s = getSettings();
  const fileBase = `${courseName} - ${lecture.title}`;

  if (editing) {
    return (
      <div className="space-y-3">
        <textarea className="input min-h-[60vh] py-3 font-mono text-sm leading-relaxed" value={draft} onChange={(e) => setDraft(e.target.value)} dir="rtl" />
        <div className="flex gap-2">
          <button className="btn-primary flex-1" onClick={async () => { await db.lectures.update(lecture.id!, { summary: draft }); setEditing(false); toast('הסיכום נשמר'); }}>שמירה</button>
          <button className="btn-ghost" onClick={() => setEditing(false)}>ביטול</button>
        </div>
      </div>
    );
  }

  if (!lecture.summary) {
    const canManual = (lecture.transcript?.length ?? 0) > 0;
    return (
      <div className="space-y-4">
        {!canManual && (
          <p className="card p-6 text-center text-ink-soft dark:text-slate-400">
            {['preparing', 'transcribing', 'summarizing'].includes(lecture.status) ? 'הסיכום יופיע כאן בסיום העיבוד.' : 'עוד אין סיכום לשיעור הזה.'}
          </p>
        )}
        {canManual && (
          <div className="card p-4 space-y-3">
            <h3 className="font-bold">סיכום ידני (בלי מפתח, דרך צ'אט)</h3>
            <p className="text-sm text-ink-soft dark:text-slate-300">
              העתק את הבקשה המלאה (הוראות + תמלול), הדבק בצ'אט עם Claude, Gemini או ChatGPT, והדבק כאן את התשובה.
            </p>
            <button className="btn-soft w-full" onClick={() => copyText(buildSummaryPrompt(s, {
              courseName,
              lectureTitle: lecture.title,
              dateText: new Date(lecture.createdAt).toLocaleDateString('he-IL'),
              transcript: lecture.transcript ?? [],
              images,
            }, 0))}>
              {Icon.copy()} העתקת הבקשה לסיכום
            </button>
            <textarea className="input min-h-[140px] py-2" placeholder="הדבק כאן את הסיכום שקיבלת..." value={manual} onChange={(e) => setManual(e.target.value)} />
            <button className="btn-primary w-full" disabled={!manual.trim()} onClick={async () => {
              await db.lectures.update(lecture.id!, { summary: manual.trim(), summaryModel: 'ידני', status: 'done', error: undefined });
              setManual('');
            }}>
              שמירת הסיכום
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2 mb-3">
        <button className="btn-soft min-h-[38px] text-sm" onClick={() => copyText(lecture.summary!)}>{Icon.copy()} העתקה</button>
        <button className="btn-soft min-h-[38px] text-sm" onClick={() => saveFile(`${fileBase}.md`, summaryMarkdown(lecture, courseName), 'text/markdown;charset=utf-8')}>{Icon.download()} Markdown</button>
        <button className="btn-soft min-h-[38px] text-sm" onClick={() => saveFile(`${fileBase}.txt`, markdownToText(lecture.summary!))}>{Icon.download()} טקסט</button>
        <button className="btn-ghost min-h-[38px] text-sm" onClick={() => { setDraft(lecture.summary!); setEditing(true); }}>{Icon.edit()} עריכה</button>
      </div>
      <article className="card p-5">
        <Markdown text={lecture.summary} />
      </article>
      {lecture.summaryModel && <p className="text-xs text-ink-soft dark:text-slate-500 mt-2">נוצר על ידי {lecture.summaryModel}. כדאי לבדוק נוסחאות מול הלוח.</p>}
    </div>
  );
}

/* ---------- לשונית תמלול ---------- */
function TranscriptTab({ lecture, onSeek }: { lecture: Lecture; onSeek: (t: number) => void }) {
  const [q, setQ] = useState('');
  const segs = lecture.transcript ?? [];
  if (!segs.length) {
    return <p className="card p-6 text-center text-ink-soft dark:text-slate-400">{lecture.status === 'done' || lecture.status === 'error' ? 'אין תמלול.' : 'התמלול יופיע כאן בסיום העיבוד.'}</p>;
  }
  const shown = q.trim() ? segs.filter((s) => s.text.includes(q.trim())) : segs;
  return (
    <div>
      <div className="flex flex-wrap gap-2 mb-3">
        <input className="input flex-1 min-w-[160px] min-h-[38px]" placeholder="חיפוש בתמלול" value={q} onChange={(e) => setQ(e.target.value)} aria-label="חיפוש בתמלול" />
        <button className="btn-soft min-h-[38px] text-sm" onClick={() => copyText(transcriptText(lecture))}>{Icon.copy()} העתקה</button>
        <button className="btn-soft min-h-[38px] text-sm" onClick={() => saveFile(`${lecture.title} - תמלול.txt`, transcriptText(lecture))}>{Icon.download()} ייצוא</button>
      </div>
      <ol className="card divide-y divide-slate-100 dark:divide-slate-800">
        {shown.map((s, i) => (
          <li key={i} className="p-3 flex gap-3 items-start">
            <button className="shrink-0 ltr text-xs font-bold tabular-nums text-brand-700 dark:text-brand-100 bg-brand-50 dark:bg-slate-800 rounded-lg px-2 py-1 mt-0.5" onClick={() => onSeek(s.start)} aria-label={`נגן מ-${fmt(s.start)}`}>
              {fmt(s.start)}
            </button>
            <p className="leading-relaxed flex-1" dir="rtl"><InlineMath text={s.text} /></p>
          </li>
        ))}
      </ol>
      {lecture.transcriptModel && <p className="text-xs text-ink-soft dark:text-slate-500 mt-2">תומלל על ידי {lecture.transcriptModel}. לחיצה על זמן מנגנת מאותה נקודה.</p>}
    </div>
  );
}

/* ---------- לשונית תמונות ---------- */
function ImagesTab({ lectureId, images }: { lectureId: number; images: { id?: number; blob: Blob; caption?: string }[] }) {
  const camRef = useRef<HTMLInputElement>(null);
  const galRef = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<string | null>(null);
  const urls = useObjectUrls(images.map((i) => i.blob));
  async function add(files: FileList | null) {
    if (!files) return;
    for (const f of files) await db.images.add({ lectureId, blob: f, createdAt: Date.now() });
    if (camRef.current) camRef.current.value = '';
    if (galRef.current) galRef.current.value = '';
  }
  return (
    <div>
      <div className="grid grid-cols-2 gap-2 mb-3">
        <button className="btn-soft" onClick={() => camRef.current?.click()}>{Icon.camera()} צילום הלוח</button>
        <button className="btn-soft" onClick={() => galRef.current?.click()}>{Icon.upload('w-5 h-5')} מהגלריה</button>
        <input ref={camRef} type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => add(e.target.files)} />
        <input ref={galRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => add(e.target.files)} />
      </div>
      {images.length === 0 ? (
        <p className="card p-6 text-center text-ink-soft dark:text-slate-400">צילומי לוח ושקפים נשמרים כאן, ונשלחים יחד עם התמלול כדי לדייק את הנוסחאות בסיכום.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {images.map((img, i) => (
              <div key={img.id} className="relative">
                <button className="block w-full" onClick={() => setView(urls[i])} aria-label={`הגדלת תמונה ${i + 1}`}>
                  <img src={urls[i]} alt={`תמונה ${i + 1} מהשיעור`} className="w-full aspect-[4/3] object-cover rounded-xl" />
                </button>
                <button className="absolute top-1 left-1 bg-black/60 text-white rounded-full w-9 h-9 flex items-center justify-center" aria-label="מחיקת התמונה" onClick={async () => { if (confirm('למחוק את התמונה?')) await db.images.delete(img.id!); }}>
                  {Icon.trash('w-4 h-4')}
                </button>
              </div>
            ))}
          </div>
          <p className="text-xs text-ink-soft dark:text-slate-400 mt-3">כדי שתמונות חדשות ייכנסו לסיכום, בחר "סכם מחדש" בתפריט ⋮.</p>
        </>
      )}
      {view && (
        <div className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-2" onClick={() => setView(null)} role="dialog" aria-label="תמונה מוגדלת">
          <img src={view} alt="" className="max-w-full max-h-full object-contain" />
        </div>
      )}
    </div>
  );
}

/* ---------- עריכת פרטי שיעור ---------- */
function EditLectureSheet({ open, onClose, lecture, courses }: { open: boolean; onClose: () => void; lecture: Lecture; courses: { id?: number; name: string }[] }) {
  const [title, setTitle] = useState(lecture.title);
  const [courseId, setCourseId] = useState(lecture.courseId);
  useEffect(() => {
    if (open) {
      setTitle(lecture.title);
      setCourseId(lecture.courseId);
    }
  }, [open, lecture.title, lecture.courseId]);
  return (
    <Sheet open={open} onClose={onClose} title="פרטי השיעור">
      <div className="space-y-4">
        <div>
          <label className="label" htmlFor="le-title">כותרת</label>
          <input id="le-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="le-course">קורס</label>
          <select id="le-course" className="input" value={courseId} onChange={(e) => setCourseId(Number(e.target.value))}>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <button className="btn-primary w-full" disabled={!title.trim()} onClick={async () => { await db.lectures.update(lecture.id!, { title: title.trim(), courseId }); onClose(); }}>שמירה</button>
      </div>
    </Sheet>
  );
}
