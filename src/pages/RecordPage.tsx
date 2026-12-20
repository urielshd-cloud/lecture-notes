import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { db } from '../db/db';
import { fmt } from '../services/audio/audioPrep';
import { recording } from '../services/recordingController';
import { go, Icon, TopBar, toast } from '../components/ui';

function useRecordingState() {
  return useSyncExternalStore(
    (cb) => recording.subscribe(cb),
    () => `${recording.lectureId}|${recording.recorder?.getState()}|${recording.lastWarning}`,
  );
}

export function RecordPage() {
  useRecordingState();
  const id = recording.lectureId;
  const lecture = useLiveQuery(() => (id ? db.lectures.get(id) : undefined), [id]);
  const course = useLiveQuery(() => (lecture ? db.courses.get(lecture.courseId) : undefined), [lecture?.courseId]);
  const segments = useLiveQuery(() => (id ? db.audio.where('lectureId').equals(id).count() : 0), [id]) ?? 0;
  const imageCount = useLiveQuery(() => (id ? db.images.where('lectureId').equals(id).count() : 0), [id]) ?? 0;
  const [elapsed, setElapsed] = useState(0);
  const [bars, setBars] = useState<number[]>(() => Array(28).fill(0));
  const [stopping, setStopping] = useState(false);
  const camRef = useRef<HTMLInputElement>(null);
  const state = recording.recorder?.getState() ?? 'idle';

  useEffect(() => {
    let raf = 0;
    let last = 0;
    const tick = (t: number) => {
      if (t - last > 120) {
        last = t;
        const r = recording.recorder;
        if (r) {
          setElapsed(r.getElapsedMs());
          const lvl = r.getLevel();
          setBars((b) => [...b.slice(1), lvl]);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // אזהרה לפני סגירת הדף בזמן הקלטה בדפדפן
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (recording.active && recording.recorder?.kind === 'web') {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    addEventListener('beforeunload', h);
    return () => removeEventListener('beforeunload', h);
  }, []);

  if (!id) {
    return (
      <>
        <TopBar title="הקלטה" back="/" />
        <main className="max-w-3xl mx-auto p-6 text-center">
          <p className="card p-6">אין הקלטה פעילה כרגע.</p>
          <button className="btn-primary mt-4" onClick={() => go('/')}>חזרה לבית</button>
        </main>
      </>
    );
  }

  async function stop() {
    setStopping(true);
    try {
      const lid = await recording.stop();
      if (lid) go(`/lecture/${lid}`);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setStopping(false);
    }
  }

  async function addImages(files: FileList | null) {
    if (!files || !id) return;
    for (const f of files) await db.images.add({ lectureId: id, blob: f, createdAt: Date.now() });
    toast(files.length > 1 ? `נוספו ${files.length} תמונות` : 'התמונה נוספה');
    if (camRef.current) camRef.current.value = '';
  }

  const native = recording.recorder?.kind === 'native';
  return (
    <>
      <TopBar title={lecture?.title ?? 'הקלטה'} back="/" />
      <main className="max-w-xl mx-auto px-4 pb-10 flex flex-col items-center text-center">
        <p className="mt-4 text-sm font-semibold" style={{ color: course?.color }}>{course?.name}</p>

        <div className="relative mt-8 mb-6 w-40 h-40 flex items-center justify-center">
          {state === 'recording' && <span className="pulse-ring absolute inset-6 rounded-full" aria-hidden />}
          <span className={`relative w-28 h-28 rounded-full flex items-center justify-center text-white shadow-lg ${state === 'recording' ? 'bg-rec' : 'bg-slate-400'}`}>
            {Icon.mic('w-12 h-12')}
          </span>
        </div>

        <div className="text-6xl font-extrabold tabular-nums tracking-tight ltr" aria-live="off">{fmt(elapsed / 1000)}</div>
        <p className="mt-2 font-semibold" role="status">
          {state === 'recording' ? <span className="text-rec">● מקליט</span> : state === 'paused' ? 'ההקלטה מושהית' : 'שומר...'}
        </p>

        <div className="flex items-center gap-[3px] h-14 mt-5" aria-hidden>
          {bars.map((v, i) => (
            <span key={i} className="w-1.5 rounded-full bg-brand-500/80 transition-all" style={{ height: `${Math.max(6, v * 56)}px` }} />
          ))}
        </div>

        <div className="flex items-center justify-center gap-5 mt-8">
          {state === 'paused' ? (
            <button className="w-16 h-16 rounded-full bg-white dark:bg-slate-800 shadow flex items-center justify-center" onClick={() => recording.resume()} aria-label="המשך הקלטה">
              {Icon.play()}
            </button>
          ) : (
            <button className="w-16 h-16 rounded-full bg-white dark:bg-slate-800 shadow flex items-center justify-center" onClick={() => recording.pause()} aria-label="השהיית הקלטה" disabled={state !== 'recording'}>
              {Icon.pause()}
            </button>
          )}
          <button className="w-24 h-24 rounded-full bg-ink dark:bg-white dark:text-ink text-white shadow-lg flex flex-col items-center justify-center" onClick={stop} disabled={stopping} aria-label="עצור וסכם">
            {Icon.stop()}
            <span className="text-xs font-bold mt-1">{stopping ? 'שומר' : 'עצור וסכם'}</span>
          </button>
          <button className="w-16 h-16 rounded-full bg-white dark:bg-slate-800 shadow flex flex-col items-center justify-center relative" onClick={() => camRef.current?.click()} aria-label="צילום הלוח">
            {Icon.camera('w-6 h-6')}
            {imageCount > 0 && <span className="absolute -top-1 -left-1 bg-brand-600 text-white text-xs rounded-full w-6 h-6 flex items-center justify-center">{imageCount}</span>}
          </button>
          <input ref={camRef} type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => addImages(e.target.files)} />
        </div>

        {recording.lastWarning && <p className="mt-6 card p-3 text-sm text-amber-800 dark:text-amber-300 border-amber-300" role="alert">{recording.lastWarning}</p>}

        <div className="mt-8 card p-4 text-sm text-right text-ink-soft dark:text-slate-300 leading-relaxed w-full">
          {native ? (
            <p>ההקלטה רצה ברקע עם התראה קבועה. <b>אפשר לכבות את המסך</b> או לעבור לאפליקציה אחרת.</p>
          ) : (
            <p>בדפדפן, <b>השאר את המסך דלוק והאפליקציה פתוחה</b> כדי שההקלטה לא תיעצר. בשיעור ארוך אפשר גם להקליט באפליקציית ההקלטה של הטלפון ולהעלות את הקובץ אחר כך.</p>
          )}
          <p className="mt-2">ההקלטה נשמרת במכשיר כל כמה שניות{segments > 0 ? ` (${segments} חלקים מלאים כבר שמורים)` : ''}.</p>
        </div>
      </main>
    </>
  );
}
