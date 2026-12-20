import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { COURSE_COLORS, db } from '../db/db';
import { probeDuration } from '../services/audio/audioPrep';
import { processLecture } from '../services/pipeline';
import { recording } from '../services/recordingController';
import { getSettings } from '../services/settings';
import { go, Icon, Sheet, toast } from './ui';

export const AUDIO_ACCEPT =
  'audio/*,video/mp4,video/webm,video/3gpp,.m4a,.mp3,.wav,.ogg,.oga,.opus,.amr,.awb,.3gp,.3gpp,.aac,.flac,.webm,.wma,.mp4,.mka';

export function defaultTitle() {
  const d = new Date();
  return `שיעור ${d.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })}`;
}

/** חלון יצירת שיעור: בחירת קורס וכותרת, ואז הקלטה או העלאת קובץ */
export function NewLectureSheet({
  open,
  mode,
  courseId,
  onClose,
}: {
  open: boolean;
  mode: 'record' | 'upload';
  courseId?: number;
  onClose: () => void;
}) {
  const courses = useLiveQuery(() => db.courses.orderBy('createdAt').toArray(), []) ?? [];
  const [selected, setSelected] = useState<number | 'new' | ''>('');
  const [newName, setNewName] = useState('');
  const [title, setTitle] = useState(defaultTitle());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(defaultTitle());
    setError('');
    const last = Number(localStorage.getItem('lecture-notes.last-course')) || undefined;
    const pick = courseId ?? (courses.some((c) => c.id === last) ? last : courses[0]?.id);
    setSelected(pick ?? (courses.length ? '' : 'new'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, courseId, courses.length]);

  async function resolveCourse(): Promise<number | null> {
    if (selected === 'new') {
      const name = newName.trim();
      if (!name) {
        setError('כתוב שם לקורס החדש');
        return null;
      }
      const count = await db.courses.count();
      const id = await db.courses.add({ name, color: COURSE_COLORS[count % COURSE_COLORS.length], createdAt: Date.now() });
      setNewName('');
      return id;
    }
    if (selected === '') {
      setError('בחר קורס');
      return null;
    }
    return selected;
  }

  async function startRecording() {
    setBusy(true);
    setError('');
    try {
      const cid = await resolveCourse();
      if (cid == null) return;
      localStorage.setItem('lecture-notes.last-course', String(cid));
      await recording.start(cid, title.trim() || defaultTitle());
      onClose();
      go('/record');
    } catch (e) {
      const msg = (e as Error).message;
      setError(/denied|NotAllowed|Permission/i.test(msg) ? 'אין הרשאה למיקרופון. אשר גישה למיקרופון בהגדרות הדפדפן או המכשיר.' : msg);
    } finally {
      setBusy(false);
    }
  }

  async function onFiles(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setError('');
    try {
      const cid = await resolveCourse();
      if (cid == null) return;
      localStorage.setItem('lecture-notes.last-course', String(cid));
      // כמה קבצים = חלקים של אותו שיעור, לפי סדר השם
      const list = [...files].sort((a, b) => a.name.localeCompare(b.name, 'he', { numeric: true }));
      const baseTitle = title.trim() || list[0].name.replace(/\.[^.]+$/, '');
      const lectureId = await db.lectures.add({
        courseId: cid,
        title: baseTitle,
        createdAt: list[0].lastModified || Date.now(),
        source: 'upload',
        durationSec: 0,
        status: 'pending',
      });
      let total = 0;
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        const dur = await probeDuration(f);
        total += dur;
        await db.audio.add({ lectureId, index: i, blob: f, mimeType: f.type || guessMime(f.name), durationSec: dur, fileName: f.name });
      }
      await db.lectures.update(lectureId, { durationSec: Math.round(total) });
      onClose();
      toast('הקובץ נשמר');
      go(`/lecture/${lectureId}`);
      if (getSettings().autoProcess) void processLecture(lectureId);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={mode === 'record' ? 'הקלטה חדשה' : 'העלאת קובץ הקלטה'}>
      <div className="space-y-4">
        <div>
          <label className="label" htmlFor="nl-course">קורס</label>
          <select id="nl-course" className="input" value={selected} onChange={(e) => setSelected(e.target.value === 'new' ? 'new' : e.target.value ? Number(e.target.value) : '')}>
            {courses.length > 0 && <option value="">בחר קורס...</option>}
            {courses.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
            <option value="new">+ קורס חדש</option>
          </select>
          {selected === 'new' && (
            <input className="input mt-2" placeholder='שם הקורס, למשל "אלגברה ליניארית"' value={newName} onChange={(e) => setNewName(e.target.value)} autoFocus id="nl-new-course" />
          )}
        </div>
        <div>
          <label className="label" htmlFor="nl-title">כותרת השיעור</label>
          <input id="nl-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="למשל: תנאים שקולים להפיכות" />
        </div>
        {error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>}
        {mode === 'record' ? (
          <button className="btn-rec w-full text-lg min-h-[52px]" onClick={startRecording} disabled={busy}>
            {Icon.mic()} התחל הקלטה
          </button>
        ) : (
          <>
            <input ref={fileRef} type="file" accept={AUDIO_ACCEPT} multiple className="hidden" onChange={(e) => onFiles(e.target.files)} id="nl-file" />
            <button className="btn-primary w-full text-lg min-h-[52px]" onClick={() => fileRef.current?.click()} disabled={busy}>
              {Icon.upload()} {busy ? 'שומר...' : 'בחר קובץ מהמכשיר'}
            </button>
            <p className="text-xs text-ink-soft dark:text-slate-400 leading-relaxed">
              כל פורמט נפוץ: m4a, mp3, wav, ogg, amr, aac, flac, webm ועוד, גם הקלטה של שעתיים. אפשר לבחור כמה קבצים — הם יחוברו לשיעור אחד לפי סדר השם.
            </p>
          </>
        )}
      </div>
    </Sheet>
  );
}

function guessMime(name: string) {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    m4a: 'audio/mp4', mp4: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg',
    amr: 'audio/amr', awb: 'audio/amr-wb', '3gp': 'audio/3gpp', '3gpp': 'audio/3gpp', aac: 'audio/aac', flac: 'audio/flac', webm: 'audio/webm',
  };
  return map[ext] ?? 'application/octet-stream';
}
