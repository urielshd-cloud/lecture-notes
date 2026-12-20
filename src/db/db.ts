import Dexie, { type Table } from 'dexie';

/** כל המידע נשמר מקומית במכשיר (IndexedDB) — שום דבר לא עולה לשרת שלנו */

export interface Course {
  id?: number;
  name: string;
  color: string;
  createdAt: number;
}

export type LectureStatus =
  | 'recording' // הקלטה פעילה
  | 'pending' // ממתין לעיבוד
  | 'preparing' // מכין את קובץ השמע (חיתוך/המרה)
  | 'transcribing'
  | 'summarizing'
  | 'done'
  | 'error';

export interface TranscriptSegment {
  /** שניות מתחילת השיעור */
  start: number;
  text: string;
}

export interface Lecture {
  id?: number;
  courseId: number;
  title: string;
  createdAt: number;
  source: 'recording' | 'upload';
  /** משך כולל בשניות (ידוע אחרי הקלטה/הכנה) */
  durationSec: number;
  status: LectureStatus;
  /** טקסט התקדמות קצר, למשל "מתמלל חלק 2 מתוך 6" */
  progressText?: string;
  progress?: { done: number; total: number };
  error?: string;
  /** סטטוס שהיה לפני השגיאה — כדי לדעת מאיפה להמשיך */
  failedAt?: LectureStatus;
  transcript?: TranscriptSegment[];
  summary?: string;
  summaryModel?: string;
  transcriptModel?: string;
  /** מזהה סשן הקלטה נייטיבי (אנדרואיד) */
  nativeSessionId?: string;
  notes?: string;
}

/** קבצי שמע של שיעור: מקטעי הקלטה, או הקובץ שהועלה */
export interface AudioPart {
  id?: number;
  lectureId: number;
  index: number;
  blob: Blob;
  mimeType: string;
  durationSec: number;
  fileName?: string;
}

/** נתחי ביניים של המקטע הנוכחי בזמן הקלטה בדפדפן — לשחזור אחרי סגירה פתאומית */
export interface LiveChunk {
  id?: number;
  lectureId: number;
  segmentIndex: number;
  seq: number;
  blob: Blob;
  mimeType: string;
  createdAt: number;
}

/** קטעי שמע מוכנים לתמלול (mp3 מונו), ותוצאת התמלול של כל אחד — מאפשר להמשיך אחרי הפסקה */
export interface PreparedChunk {
  id?: number;
  lectureId: number;
  index: number;
  offsetSec: number;
  durationSec: number;
  blob: Blob;
  mimeType: string;
  segments?: TranscriptSegment[];
}

export interface LectureImage {
  id?: number;
  lectureId: number;
  blob: Blob;
  createdAt: number;
  caption?: string;
}

class LectureDB extends Dexie {
  courses!: Table<Course, number>;
  lectures!: Table<Lecture, number>;
  audio!: Table<AudioPart, number>;
  liveChunks!: Table<LiveChunk, number>;
  prepared!: Table<PreparedChunk, number>;
  images!: Table<LectureImage, number>;

  constructor() {
    super('lecture-notes');
    this.version(1).stores({
      courses: '++id, name, createdAt',
      lectures: '++id, courseId, createdAt, status',
      audio: '++id, lectureId, [lectureId+index]',
      liveChunks: '++id, lectureId, [lectureId+segmentIndex+seq]',
      prepared: '++id, lectureId, [lectureId+index]',
      images: '++id, lectureId, createdAt',
    });
  }
}

export const db = new LectureDB();

export const COURSE_COLORS = ['#2f5bea', '#0f9d8a', '#e07a1f', '#c23a7a', '#7048e8', '#2b8a3e', '#d6336c', '#1c7ed6'];

export async function deleteLecture(id: number) {
  await db.transaction('rw', [db.lectures, db.audio, db.liveChunks, db.prepared, db.images], async () => {
    await db.audio.where('lectureId').equals(id).delete();
    await db.liveChunks.where('lectureId').equals(id).delete();
    await db.prepared.where('lectureId').equals(id).delete();
    await db.images.where('lectureId').equals(id).delete();
    await db.lectures.delete(id);
  });
}

export async function deleteCourse(id: number) {
  const lectures = await db.lectures.where('courseId').equals(id).toArray();
  for (const l of lectures) await deleteLecture(l.id!);
  await db.courses.delete(id);
}

/** מבקש מהדפדפן לא למחוק את הנתונים כשחסר מקום */
export async function requestPersistentStorage() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    /* לא נתמך */
  }
}
