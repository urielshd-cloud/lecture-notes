/**
 * AudioRecorderService — ממשק אחיד להקלטה, בלי תלות בפלטפורמה.
 *
 * שני מימושים:
 *  - WebAudioRecorder   — דפדפן רגיל / PWA, מבוסס MediaRecorder.
 *  - NativeAudioRecorder — אנדרואיד דרך Capacitor, עם Foreground Service מסוג מיקרופון
 *                          (ממשיך להקליט כשהמסך כבוי או כשהאפליקציה ברקע).
 *
 * ההקלטה נשמרת "במקטעים": כל מקטע הוא קובץ שמע שלם ועצמאי (ברירת מחדל 10 דקות),
 * כך שאם האפליקציה נסגרת באמצע — כל המקטעים שהסתיימו כבר שמורים, ומהמקטע הנוכחי
 * נשמרים נתחים כל כמה שניות.
 */

export interface RecorderOptions {
  /** אורך מקטע בשניות (ברירת מחדל 600) */
  segmentSeconds: number;
  /** קצב נתונים בביט לשנייה (ברירת מחדל 32000 — מספיק לדיבור) */
  bitrate: number;
  /** כותרת ההתראה הקבועה באנדרואיד */
  notificationTitle: string;
  notificationText: string;
}

/** נתח ביניים של המקטע הנוכחי (רק בדפדפן) — נשמר מיד למניעת אובדן מידע */
export interface RecorderChunk {
  segmentIndex: number;
  seq: number;
  blob: Blob;
  mimeType: string;
}

/** מקטע שהסתיים — קובץ שמע שלם ועצמאי */
export interface RecordedSegment {
  segmentIndex: number;
  blob: Blob;
  mimeType: string;
  durationSec: number;
}

export interface RecorderCallbacks {
  /** נקרא כל כמה שניות עם נתח של המקטע הנוכחי (רק בדפדפן) */
  onChunk?: (chunk: RecorderChunk) => void | Promise<void>;
  /** נקרא כשמקטע שלם הסתיים ונשמר */
  onSegment: (segment: RecordedSegment) => void | Promise<void>;
  onError?: (error: Error) => void;
  /** ההקלטה נעצרה מבחוץ (למשל המערכת עצרה את המיקרופון) */
  onInterrupted?: (reason: string) => void;
  /** ההקלטה נעצרה מעצמה (התראה, שגיאה, ניתוק מיקרופון) — הבקר צריך לסיים את השיעור */
  onStopped?: () => void;
}

export type RecorderState = 'idle' | 'recording' | 'paused';

export interface AudioRecorderService {
  readonly kind: 'web' | 'native';
  /** האם ההקלטה ממשיכה גם כשהמסך כבוי */
  readonly supportsBackground: boolean;
  isSupported(): Promise<boolean>;
  /** בקשת הרשאות (מיקרופון, ובאנדרואיד גם התראות) */
  requestPermissions(): Promise<boolean>;
  start(options: RecorderOptions, callbacks: RecorderCallbacks): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  /** עוצר ומחזיר רק לאחר שהמקטע האחרון נמסר דרך onSegment */
  stop(): Promise<void>;
  getState(): RecorderState;
  /** זמן הקלטה נטו (ללא השהיות) במילישניות */
  getElapsedMs(): number;
  /** עוצמת קול נוכחית 0..1 לאינדיקטור הוויזואלי */
  getLevel(): number;
}

export const DEFAULT_RECORDER_OPTIONS: RecorderOptions = {
  segmentSeconds: 600,
  bitrate: 32000,
  notificationTitle: 'מקליט שיעור',
  notificationText: 'ההקלטה פעילה — אפשר לכבות את המסך',
};
