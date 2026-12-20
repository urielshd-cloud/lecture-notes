import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { COURSE_COLORS, db, deleteCourse } from '../db/db';
import { fmt } from '../services/audio/audioPrep';
import { NewLectureSheet } from '../components/NewLecture';
import { formatDate, go, Icon, Sheet, StatusBadge, TopBar } from '../components/ui';

export function CoursePage({ id }: { id: number }) {
  const course = useLiveQuery(() => db.courses.get(id), [id]);
  const lectures = useLiveQuery(() => db.lectures.where('courseId').equals(id).reverse().sortBy('createdAt'), [id]);
  const [sheet, setSheet] = useState<null | 'record' | 'upload'>(null);
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState('');

  if (course === undefined) return null;
  if (!course) {
    return (
      <>
        <TopBar title="קורס לא נמצא" back="/" />
      </>
    );
  }

  return (
    <>
      <TopBar
        title={course.name}
        back="/"
        actions={
          <button className="btn-ghost px-2" aria-label="עריכת קורס" onClick={() => { setName(course.name); setColor(course.color); setEdit(true); }}>
            {Icon.edit()}
          </button>
        }
      />
      <main className="max-w-3xl mx-auto px-4 pb-16">
        <div className="grid grid-cols-2 gap-3 mt-4">
          <button className="btn-rec min-h-[52px]" onClick={() => setSheet('record')}>{Icon.mic()} הקלטה</button>
          <button className="btn-primary min-h-[52px]" onClick={() => setSheet('upload')}>{Icon.upload()} העלאת קובץ</button>
        </div>
        <h2 className="text-lg font-bold mt-7 mb-3">שיעורים ({lectures?.length ?? 0})</h2>
        {lectures?.length === 0 && <p className="card p-6 text-center text-ink-soft dark:text-slate-400">עוד אין שיעורים בקורס הזה.</p>}
        <ul className="space-y-2">
          {lectures?.map((l) => (
            <li key={l.id}>
              <button className="card w-full text-right p-4 flex items-center gap-3 hover:shadow-md transition" onClick={() => go(l.status === 'recording' ? '/record' : `/lecture/${l.id}`)}>
                <span className="flex-1 min-w-0">
                  <b className="block truncate">{l.title}</b>
                  <span className="text-xs text-ink-soft dark:text-slate-400">
                    {formatDate(l.createdAt)}{l.durationSec ? ` · ${fmt(l.durationSec)}` : ''}{l.source === 'upload' ? ' · קובץ' : ''}
                  </span>
                  {l.summary && <span className="block text-sm text-ink-soft dark:text-slate-400 truncate mt-1">{firstLine(l.summary)}</span>}
                </span>
                <StatusBadge status={l.status} />
              </button>
            </li>
          ))}
        </ul>
      </main>
      <NewLectureSheet open={!!sheet} mode={sheet ?? 'record'} courseId={id} onClose={() => setSheet(null)} />
      <Sheet open={edit} onClose={() => setEdit(false)} title="עריכת קורס">
        <div className="space-y-4">
          <div>
            <label className="label" htmlFor="ce-name">שם</label>
            <input id="ce-name" className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <span className="label">צבע</span>
            <div className="flex flex-wrap gap-2">
              {COURSE_COLORS.map((c) => (
                <button key={c} aria-label={`צבע ${c}`} onClick={() => setColor(c)} className={`w-10 h-10 rounded-full ${color === c ? 'ring-4 ring-offset-2 ring-brand-500' : ''}`} style={{ background: c }} />
              ))}
            </div>
          </div>
          <button className="btn-primary w-full" disabled={!name.trim()} onClick={async () => { await db.courses.update(id, { name: name.trim(), color }); setEdit(false); }}>
            שמירה
          </button>
          <button
            className="btn-ghost w-full text-red-600"
            onClick={async () => {
              if (!window.confirm(`למחוק את הקורס "${course.name}" ואת כל ${lectures?.length ?? 0} השיעורים שבו? אי אפשר לבטל.`)) return;
              await deleteCourse(id);
              go('/');
            }}
          >
            {Icon.trash()} מחיקת הקורס
          </button>
        </div>
      </Sheet>
    </>
  );
}

function firstLine(md: string) {
  return md.split('\n').find((l) => l.trim())?.replace(/^#+\s*/, '').replace(/[*_$`]/g, '') ?? '';
}
