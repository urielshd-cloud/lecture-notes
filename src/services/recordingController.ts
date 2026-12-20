import { Capacitor } from '@capacitor/core';
import { db } from '../db/db';
import { createRecorder, type AudioRecorderService, type RecorderCallbacks } from './audio';
import { NativeAudioRecorder, readNativeFile } from './audio/NativeAudioRecorder';
import { BackgroundRecorder } from './audio/nativePlugin';
import { processLecture } from './pipeline';
import { getSettings } from './settings';

/**
 * מנהל את ההקלטה הפעילה ברמת האפליקציה (לא ברמת מסך), כך שאפשר לנווט בין מסכים
 * בזמן הקלטה. כל מקטע/נתח נשמר מיד ב-IndexedDB.
 */
type Listener = () => void;

class RecordingController {
  recorder: AudioRecorderService | null = null;
  lectureId: number | null = null;
  courseId: number | null = null;
  startedAt = 0;
  lastWarning = '';
  private stopping = false;
  private listeners = new Set<Listener>();

  subscribe(l: Listener) {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  }
  private emit() {
    this.listeners.forEach((l) => l());
  }

  get active() {
    return !!this.recorder && this.recorder.getState() !== 'idle';
  }

  async start(courseId: number, title: string) {
    if (this.active) throw new Error('כבר יש הקלטה פעילה');
    const s = getSettings();
    const recorder = createRecorder();
    if (!(await recorder.isSupported())) throw new Error('המכשיר או הדפדפן לא תומכים בהקלטה. אפשר להעלות קובץ הקלטה במקום.');
    const lectureId = await db.lectures.add({
      courseId,
      title,
      createdAt: Date.now(),
      source: 'recording',
      durationSec: 0,
      status: 'recording',
    });
    this.lastWarning = '';
    try {
      await recorder.start(
        {
          segmentSeconds: Math.max(60, s.segmentMinutes * 60),
          bitrate: s.recordBitrate,
          notificationTitle: 'מקליט שיעור',
          notificationText: title,
        },
        this.callbacks(lectureId),
      );
    } catch (e) {
      await db.lectures.delete(lectureId);
      throw e;
    }
    if (recorder.kind === 'native') {
      const sid = (recorder as unknown as { sessionId?: string }).sessionId;
      if (sid) await db.lectures.update(lectureId, { nativeSessionId: sid });
    }
    this.recorder = recorder;
    this.lectureId = lectureId;
    this.courseId = courseId;
    this.startedAt = Date.now();
    this.holdLock(lectureId);
    this.emit();
    return lectureId;
  }

  private callbacks(lectureId: number): RecorderCallbacks {
    return {
          onChunk: async (c) => {
            await db.liveChunks.add({ lectureId, segmentIndex: c.segmentIndex, seq: c.seq, blob: c.blob, mimeType: c.mimeType, createdAt: Date.now() });
          },
          onSegment: async (seg) => {
            await db.transaction('rw', db.audio, db.liveChunks, async () => {
              const exists = await db.audio.where('[lectureId+index]').equals([lectureId, seg.segmentIndex]).count();
              if (!exists) {
                await db.audio.add({ lectureId, index: seg.segmentIndex, blob: seg.blob, mimeType: seg.mimeType, durationSec: seg.durationSec });
              }
              await db.liveChunks.where('lectureId').equals(lectureId).filter((c) => c.segmentIndex === seg.segmentIndex).delete();
            });
          },
          onError: (e) => {
            this.lastWarning = e.message;
            this.emit();
          },
          onInterrupted: (reason) => {
            this.lastWarning = reason;
            this.emit();
          },
          onStopped: () => {
            if (this.lectureId === lectureId) void this.stop();
          },
    };
  }

  /** אנדרואיד: אם ההקלטה המשיכה ברקע בזמן שהממשק נסגר — מתחברים אליה מחדש */
  async reattachNative() {
    if (this.active || !Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('BackgroundRecorder')) return;
    const st = await BackgroundRecorder.getStatus().catch(() => null);
    if (!st?.recording || !st.sessionId) return;
    const lecture = await db.lectures.where('status').equals('recording').filter((l) => l.nativeSessionId === st.sessionId).first();
    if (!lecture) return;
    const rec = new NativeAudioRecorder();
    const known = (await db.audio.where('lectureId').equals(lecture.id!).toArray()).map((a) => a.index);
    await rec.attach(st.sessionId, this.callbacks(lecture.id!), known);
    this.recorder = rec;
    this.lectureId = lecture.id!;
    this.courseId = lecture.courseId;
    this.startedAt = lecture.createdAt;
    this.holdLock(lecture.id!);
    this.emit();
  }

  private releaseLock?: () => void;
  /** נעילה בין לשוניות: לשונית אחרת לא "תשחזר" הקלטה שעדיין רצה כאן */
  private holdLock(lectureId: number) {
    try {
      navigator.locks?.request(`rec-${lectureId}`, () => new Promise<void>((res) => (this.releaseLock = res)));
    } catch {
      /* לא נתמך */
    }
  }

  async pause() {
    try {
      await this.recorder?.pause();
    } catch {
      this.lastWarning = 'המכשיר לא תומך בהשהיה — ההקלטה ממשיכה.';
    }
    this.emit();
  }
  async resume() {
    try {
      await this.recorder?.resume();
    } catch {
      this.lastWarning = 'לא הצלחתי להמשיך את ההקלטה.';
    }
    this.emit();
  }

  /** עוצר, שומר ומתחיל עיבוד אוטומטי */
  async stop(): Promise<number | null> {
    const rec = this.recorder;
    const id = this.lectureId;
    if (!rec || id == null || this.stopping) return null;
    this.stopping = true;
    try {
      const elapsed = rec.getElapsedMs();
      await rec.stop();
      // מקטע שלא הצליח להישמר (למשל חוסר מקום) — משחזרים מהנתחים
      await mergeLiveChunks(id);
      const parts = await db.audio.where('lectureId').equals(id).toArray();
      const total = parts.reduce((a, p) => a + (p.durationSec || 0), 0) || elapsed / 1000;
      await db.lectures.update(id, { status: 'pending', durationSec: Math.round(total) });
      const lecture = await db.lectures.get(id);
      if (lecture?.nativeSessionId && rec instanceof NativeAudioRecorder) {
        // מוחקים מהדיסק רק אם כל המקטעים באמת נשמרו באפליקציה
        const saved = new Set(parts.map((p) => p.index));
        const allSaved = rec.lastSegments.filter((x) => x.sizeBytes > 0).every((x) => saved.has(x.index));
        if (allSaved) await BackgroundRecorder.deleteSession({ sessionId: lecture.nativeSessionId }).catch(() => undefined);
        else await db.lectures.update(id, { progressText: 'חלק מההקלטה לא נטען — הוא נשאר שמור במכשיר וייטען בפתיחה הבאה.' });
      }
    } finally {
      this.recorder = null;
      this.lectureId = null;
      this.stopping = false;
      this.releaseLock?.();
      this.releaseLock = undefined;
      this.emit();
    }
    if (getSettings().autoProcess) void processLecture(id);
    return id;
  }
}

export const recording = new RecordingController();

/**
 * שחזור אחרי סגירה פתאומית: שיעור שנשאר במצב "מקליט" בלי הקלטה פעילה —
 * מאחדים את הנתחים שנשמרו (בדפדפן) או מייבאים את הקבצים מהשירות הנייטיבי.
 */
export async function recoverInterruptedRecordings() {
  const native = Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('BackgroundRecorder');
  let nativeStatus: { recording: boolean; sessionId?: string } | null = null;
  if (native) nativeStatus = await BackgroundRecorder.getStatus().catch(() => null);

  let held = new Set<string>();
  try {
    const q = await navigator.locks?.query();
    held = new Set((q?.held ?? []).map((x) => x.name ?? ''));
  } catch {
    /* לא נתמך */
  }
  const stuck = await db.lectures.where('status').equals('recording').toArray();
  for (const l of stuck) {
    if (recording.lectureId === l.id) continue;
    if (held.has(`rec-${l.id}`)) continue; // ההקלטה עדיין רצה בלשונית אחרת
    // באנדרואיד ההקלטה אולי עדיין רצה ברקע — לא נוגעים בה; המשתמש יעצור מההתראה
    if (nativeStatus?.recording && nativeStatus.sessionId === l.nativeSessionId) continue;

    const id = l.id!;
    if (native && l.nativeSessionId) {
      const { sessions } = await BackgroundRecorder.listSessions().catch(() => ({ sessions: [] as { sessionId: string; segments: any[] }[] }));
      const sess = sessions.find((x) => x.sessionId === l.nativeSessionId);
      let complete = true;
      for (const seg of sess?.segments ?? []) {
        const has = await db.audio.where('[lectureId+index]').equals([id, seg.index]).count();
        if (has || !seg.sizeBytes) continue;
        try {
          const blob = await readNativeFile(seg);
          // משך 0 = מקטע שנקטע בקריסה; המשך המדויק יחושב בזמן העיבוד
          await db.audio.add({ lectureId: id, index: seg.index, blob, mimeType: seg.mimeType || 'audio/aac', durationSec: seg.durationMs / 1000 });
        } catch {
          complete = false;
        }
      }
      if (sess && complete) await BackgroundRecorder.deleteSession({ sessionId: sess.sessionId }).catch(() => undefined);
    }

    await mergeLiveChunks(id);
    const parts = await db.audio.where('lectureId').equals(id).toArray();
    if (!parts.length) {
      await db.lectures.update(id, { status: 'error', error: 'ההקלטה נקטעה לפני שנשמר שמע.' });
      continue;
    }
    const total = parts.reduce((a, p) => a + (p.durationSec || 0), 0);
    await db.lectures.update(id, {
      status: 'pending',
      durationSec: Math.round(total),
      progressText: 'ההקלטה נקטעה (האפליקציה נסגרה) — מה שהוקלט עד אז נשמר.',
    });
  }
}

/** מאחד נתחי ביניים (כל 5 שניות) של מקטעים שלא נשמרו במלואם לקובץ אחד לכל מקטע */
async function mergeLiveChunks(id: number) {
  const chunks = await db.liveChunks.where('lectureId').equals(id).toArray();
  const bySeg = new Map<number, typeof chunks>();
  for (const c of chunks) bySeg.set(c.segmentIndex, [...(bySeg.get(c.segmentIndex) ?? []), c]);
  for (const [segIndex, list] of bySeg) {
    const has = await db.audio.where('[lectureId+index]').equals([id, segIndex]).count();
    if (has) continue;
    list.sort((a, b) => a.seq - b.seq || a.createdAt - b.createdAt);
    const mime = list[0].mimeType;
    const blob = new Blob(list.map((c) => c.blob), { type: mime });
    // 0 = משך לא ידוע; ffmpeg יחשב אותו בזמן העיבוד
    await db.audio.add({ lectureId: id, index: segIndex, blob, mimeType: mime, durationSec: list.length * 5 });
  }
  await db.liveChunks.where('lectureId').equals(id).delete();
}
