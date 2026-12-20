import { db, type Lecture, type LectureStatus, type TranscriptSegment } from '../db/db';
import { prepareAudio, type PreparedPiece } from './audio/audioPrep';
import { summarize, transcribeChunk } from './ai/providers';
import { getSettings, hasTranscribeKey } from './settings';

/**
 * תהליך העיבוד אחרי סיום הקלטה/העלאה:
 *   1. הכנה — המרה ל-MP3 מונו וחיתוך לקטעים (ffmpeg.wasm, במכשיר)
 *   2. תמלול — כל קטע בנפרד; כל קטע שהסתיים נשמר, כך שאפשר להמשיך מאותה נקודה אחרי הפסקה
 *   3. סיכום — התמלול המלא (ותמונות הלוח) נשלח למודל שפה
 * הסטטוס נשמר במסד הנתונים, והממשק מתעדכן ממנו אוטומטית.
 */

const running = new Map<number, AbortController>();
let queue: Promise<void> = Promise.resolve();

async function patch(id: number, p: Partial<Lecture>) {
  await db.lectures.update(id, p);
}

export function isProcessing(id: number) {
  return running.has(id);
}

export function cancelProcessing(id: number) {
  running.get(id)?.abort();
}

/** מוסיף שיעור לתור העיבוד (אחד בכל פעם, כדי לא לחרוג ממגבלות השכבה החינמית) */
export function processLecture(id: number, opts: { from?: 'start' | 'summary' } = {}): Promise<void> {
  if (running.has(id)) return Promise.resolve();
  const ctrl = new AbortController();
  running.set(id, ctrl);
  const job = queue.then(() => runPipeline(id, ctrl.signal, opts).finally(() => running.delete(id)));
  queue = job.catch(() => undefined);
  void db.lectures.get(id).then((l) => {
    if (l && (l.status === 'pending' || l.status === 'error')) return patch(id, { status: 'pending', progressText: 'ממתין בתור לעיבוד...', error: undefined });
  });
  return job;
}

async function runPipeline(id: number, signal: AbortSignal, opts: { from?: 'start' | 'summary' }) {
  const s = getSettings();
  let stage: LectureStatus = 'preparing';
  try {
    if (signal.aborted) throw new DOMException('בוטל', 'AbortError');
    const lecture = await db.lectures.get(id);
    if (!lecture) return;
    const course = await db.courses.get(lecture.courseId);
    const courseName = course?.name ?? 'כללי';

    if (opts.from === 'start') {
      await db.prepared.where('lectureId').equals(id).delete();
      await patch(id, { transcript: undefined, summary: undefined });
    }

    const needSummaryOnly = opts.from === 'summary' && (lecture.transcript?.length ?? 0) > 0;
    let transcript: TranscriptSegment[] = lecture.transcript ?? [];

    if (!needSummaryOnly) {
      if (s.transcribeProvider === 'gemini' && !s.geminiApiKey.trim()) throw new Error('כדי לתמלל צריך להדביק מפתח Gemini חינמי במסך ההגדרות.');
      if (!hasTranscribeKey(s)) throw new Error('כדי לתמלל צריך להדביק מפתח API במסך ההגדרות.');

      // 1. הכנה
      let prepared = await db.prepared.where('lectureId').equals(id).sortBy('index');
      if (!prepared.length) {
        stage = 'preparing';
        await patch(id, { status: 'preparing', progressText: 'מכין את קובץ השמע...', progress: undefined, error: undefined });
        const parts = await db.audio.where('lectureId').equals(id).sortBy('index');
        if (!parts.length) throw new Error('לא נמצא שמע לשיעור הזה.');
        let pieces: PreparedPiece[];
        try {
          pieces = await prepareAudio(
            parts.map((p) => ({ blob: p.blob, mimeType: p.mimeType, durationSec: p.durationSec || undefined, fileName: p.fileName })),
            Math.max(60, s.chunkMinutes * 60),
            (text, frac) =>
              void patch(id, { progressText: text, progress: frac !== undefined ? { done: Math.round(frac * 100), total: 100 } : undefined }),
            signal,
          );
        } catch (e) {
          if ((e as Error).name === 'AbortError' || signal.aborted) throw new DOMException('בוטל', 'AbortError');
          // גיבוי: אם מנוע ההמרה לא נטען — שולחים את הקבצים כמו שהם, אם הם קטנים מספיק
          const small = parts.every((p) => p.blob.size < 14 * 1024 * 1024);
          if (!small) throw new Error(`עיבוד השמע נכשל: ${(e as Error).message}`);
          let off = 0;
          pieces = parts.map((p) => {
            const piece = { offsetSec: off, durationSec: p.durationSec || 600, blob: p.blob, mimeType: p.mimeType.split(';')[0] };
            off += piece.durationSec;
            return piece;
          });
        }
        if (signal.aborted) throw new DOMException('בוטל', 'AbortError');
        if (!pieces.length) throw new Error('לא נמצא שמע בקובץ (ייתכן שההקלטה ריקה).');
        await db.prepared.bulkAdd(pieces.map((p, index) => ({ lectureId: id, index, ...p })));
        const total = pieces.reduce((a, p) => a + p.durationSec, 0);
        await patch(id, { durationSec: Math.round(total) });
        prepared = await db.prepared.where('lectureId').equals(id).sortBy('index');
      }

      // 2. תמלול
      stage = 'transcribing';
      const total = prepared.length;
      let model = lecture.transcriptModel;
      for (const chunk of prepared) {
        if (signal.aborted) throw new DOMException('בוטל', 'AbortError');
        if (chunk.segments) continue;
        const done = prepared.filter((c) => c.segments).length;
        const label = total > 1 ? `מתמלל חלק ${chunk.index + 1} מתוך ${total}...` : 'מתמלל...';
        await patch(id, { status: 'transcribing', progressText: label, progress: { done, total } });
        const r = await transcribeChunk(
          s,
          {
            blob: chunk.blob,
            mimeType: chunk.mimeType,
            durationSec: chunk.durationSec,
            partIndex: chunk.index,
            partCount: total,
            courseName,
            lectureTitle: lecture.title,
          },
          signal,
          (t) => void patch(id, { progressText: t }),
        );
        model = r.model;
        chunk.segments = r.segments;
        await db.prepared.update(chunk.id!, { segments: r.segments });
      }
      transcript = prepared.flatMap((c) => (c.segments ?? []).map((x) => ({ start: c.offsetSec + x.start, text: x.text })));
      await patch(id, { transcript, transcriptModel: model, progress: { done: total, total } });
      if (!transcript.length) throw new Error('התמלול חזר ריק — ייתכן שאין דיבור בהקלטה או שהעוצמה נמוכה מדי.');
    }

    // 3. סיכום
    stage = 'summarizing';
    if (s.summaryProvider === 'manual') {
      await patch(id, { status: 'done', progressText: undefined, progress: undefined });
      return;
    }
    await patch(id, { status: 'summarizing', progressText: 'מסכם את השיעור...', progress: undefined });
    const images = await db.images.where('lectureId').equals(id).sortBy('createdAt');
    const fresh = (await db.lectures.get(id))!;
    const r = await summarize(
      s,
      {
        courseName,
        lectureTitle: fresh.title,
        dateText: new Date(fresh.createdAt).toLocaleDateString('he-IL'),
        transcript,
        images: images.map((i) => i.blob),
      },
      signal,
      (t) => void patch(id, { progressText: t }),
    );
    await patch(id, { status: 'done', summary: r.markdown, summaryModel: r.model, progressText: undefined, progress: undefined, error: undefined });
  } catch (e) {
    const aborted = (e as Error).name === 'AbortError';
    await patch(id, {
      status: 'error',
      failedAt: stage,
      error: aborted ? 'העיבוד הופסק. אפשר להמשיך מאותה נקודה.' : (e as Error).message,
      progressText: undefined,
    });
  }
}

/** מחזיר שיעורים ש"נתקעו" באמצע עיבוד (למשל כי האפליקציה נסגרה) למצב שאפשר להמשיך ממנו */
export async function recoverInterruptedProcessing() {
  const queued = await db.lectures.where('status').equals('pending').toArray();
  for (const l of queued) if (l.progressText === 'ממתין בתור לעיבוד...') await patch(l.id!, { progressText: undefined });
  const stuck = await db.lectures.where('status').anyOf('preparing', 'transcribing', 'summarizing').toArray();
  for (const l of stuck) {
    if (running.has(l.id!)) continue;
    await patch(l.id!, {
      status: 'error',
      failedAt: l.status,
      error: 'העיבוד נקטע כשהאפליקציה נסגרה. לחץ "המשך עיבוד" — החלקים שכבר תומללו נשמרו.',
      progressText: undefined,
    });
  }
}
