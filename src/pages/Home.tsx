import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { COURSE_COLORS, db } from '../db/db';
import { fmt } from '../services/audio/audioPrep';
import { getSettings, hasTranscribeKey } from '../services/settings';
import { NewLectureSheet } from '../components/NewLecture';
import { formatDate, go, Icon, Sheet, StatusBadge, TopBar } from '../components/ui';

export function Home() {
  const courses = useLiveQuery(() => db.courses.orderBy('createdAt').toArray(), []);
  const lectures = useLiveQuery(() => db.lectures.orderBy('createdAt').reverse().limit(8).toArray(), []) ?? [];
  const counts = useLiveQuery(async () => {
    const all = await db.lectures.toArray();
    const m = new Map<number, number>();
    all.forEach((l) => m.set(l.courseId, (m.get(l.courseId) ?? 0) + 1));
    return m;
  }, []);
  const [sheet, setSheet] = useState<null | 'record' | 'upload'>(null);
  const [newCourse, setNewCourse] = useState(false);
  const [name, setName] = useState('');
  const courseMap = new Map(courses?.map((c) => [c.id!, c]));
  const needsKey = !hasTranscribeKey(getSettings());

  async function addCourse() {
    if (!name.trim()) return;
    const n = await db.courses.count();
    await db.courses.add({ name: name.trim(), color: COURSE_COLORS[n % COURSE_COLORS.length], createdAt: Date.now() });
    setName('');
    setNewCourse(false);
  }

  return (
    <>
      <TopBar
        title="מחברת הרצאות"
        actions={
          <button className="btn-ghost px-2" aria-label="הגדרות" onClick={() => go('/settings')}>
            {Icon.settings()}
          </button>
        }
      />
      <main className="max-w-3xl mx-auto px-4 pb-16">
        {needsKey && (
          <button onClick={() => go('/settings')} className="w-full text-right card p-4 mt-4 border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800 flex gap-3 items-start">
            <span className="text-amber-700 dark:text-amber-300 mt-0.5">{Icon.key()}</span>
            <span>
              <b className="block">צעד אחד לפני התמלול הראשון</b>
              <span className="text-sm text-ink-soft dark:text-slate-300">צריך להדביק מפתח Gemini חינמי (בלי כרטיס אשראי). לחץ כאן להוראות של דקה.</span>
            </span>
          </button>
        )}

        <section className="grid grid-cols-2 gap-3 mt-5" aria-label="פעולות ראשיות">
          <button onClick={() => setSheet('record')} className="relative overflow-hidden rounded-3xl bg-rec text-white p-5 min-h-[132px] flex flex-col justify-between text-right shadow-md active:scale-[.98] transition">
            <span className="w-12 h-12 rounded-full bg-white/20 flex items-center justify-center">{Icon.mic('w-7 h-7')}</span>
            <span>
              <b className="block text-xl">הקלטה חדשה</b>
              <span className="text-sm text-white/85">מקליט, ובסוף מתמלל ומסכם</span>
            </span>
          </button>
          <button onClick={() => setSheet('upload')} className="rounded-3xl bg-brand-600 text-white p-5 min-h-[132px] flex flex-col justify-between text-right shadow-md active:scale-[.98] transition">
            <span className="w-12 h-12 rounded-full bg-white/20 flex items-center justify-center">{Icon.upload('w-7 h-7')}</span>
            <span>
              <b className="block text-xl">העלאת קובץ</b>
              <span className="text-sm text-white/85">הקלטה מהטלפון, גם של שעתיים</span>
            </span>
          </button>
        </section>

        <section className="mt-8">
          <div className="flex items-center mb-3">
            <h2 className="flex-1 text-lg font-bold">הקורסים שלי</h2>
            <button className="btn-soft min-h-[38px] px-3 text-sm" onClick={() => setNewCourse(true)}>
              {Icon.plus()} קורס חדש
            </button>
          </div>
          {courses && courses.length === 0 && (
            <div className="card p-6 text-center text-ink-soft dark:text-slate-400">
              <p className="mb-3">עוד אין קורסים. צור תיקייה לכל קורס, למשל אלגברה ליניארית, פיזיקה או חדו"א.</p>
              <button className="btn-primary" onClick={() => setNewCourse(true)}>{Icon.plus()} יצירת קורס ראשון</button>
            </div>
          )}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {courses?.map((c) => (
              <button key={c.id} onClick={() => go(`/course/${c.id}`)} className="card p-4 text-right flex flex-col gap-3 min-h-[104px] hover:shadow-md transition active:scale-[.98]">
                <span className="w-10 h-10 rounded-xl flex items-center justify-center text-white" style={{ background: c.color }}>
                  {Icon.folder()}
                </span>
                <span>
                  <b className="block leading-tight">{c.name}</b>
                  <span className="text-xs text-ink-soft dark:text-slate-400">{counts?.get(c.id!) ?? 0} שיעורים</span>
                </span>
              </button>
            ))}
          </div>
        </section>

        {lectures.length > 0 && (
          <section className="mt-8">
            <h2 className="text-lg font-bold mb-3">אחרונים</h2>
            <ul className="card divide-y divide-slate-100 dark:divide-slate-800">
              {lectures.map((l) => (
                <li key={l.id}>
                  <button className="w-full text-right p-4 flex items-center gap-3" onClick={() => go(l.status === 'recording' ? '/record' : `/lecture/${l.id}`)}>
                    <span className="w-2.5 h-10 rounded-full shrink-0" style={{ background: courseMap.get(l.courseId)?.color ?? '#999' }} />
                    <span className="flex-1 min-w-0">
                      <b className="block truncate">{l.title}</b>
                      <span className="text-xs text-ink-soft dark:text-slate-400">
                        {courseMap.get(l.courseId)?.name} · {formatDate(l.createdAt)}{l.durationSec ? ` · ${fmt(l.durationSec)}` : ''}
                      </span>
                    </span>
                    <StatusBadge status={l.status} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>

      <NewLectureSheet open={!!sheet} mode={sheet ?? 'record'} onClose={() => setSheet(null)} />
      <Sheet open={newCourse} onClose={() => setNewCourse(false)} title="קורס חדש">
        <form onSubmit={(e) => { e.preventDefault(); void addCourse(); }} className="space-y-3">
          <label className="label" htmlFor="course-name">שם הקורס</label>
          <input id="course-name" className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder='למשל "חדו"א 1"' />
          <button className="btn-primary w-full" type="submit" disabled={!name.trim()}>יצירה</button>
        </form>
      </Sheet>
    </>
  );
}
