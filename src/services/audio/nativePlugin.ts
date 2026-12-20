import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

/**
 * החוזה בין קוד ה-JS לבין התוסף הנייטיבי של אנדרואיד
 * (android/app/src/main/java/.../recorder/BackgroundRecorderPlugin.java).
 *
 * התוסף מקליט ב-android.media.MediaRecorder (AAC בפורמט ADTS, מונו — עמיד לקריסות) מתוך
 * Foreground Service מסוג microphone עם התראה קבועה, ומחלק את ההקלטה
 * לקבצים נפרדים כל segmentSeconds שניות.
 */
export interface NativeSegmentInfo {
  sessionId: string;
  index: number;
  /** נתיב קובץ מלא, למשל /data/user/0/<app>/files/recordings/<session>/seg_000.aac */
  path: string;
  /** file:// URI — לקריאה ב-JS דרך Capacitor.convertFileSrc(uri) */
  uri: string;
  durationMs: number;
  sizeBytes: number;
  mimeType: string; // 'audio/aac' (ADTS)
}

export interface NativeStatus {
  recording: boolean;
  paused: boolean;
  sessionId?: string;
  elapsedMs: number;
  /** עוצמה 0..1 (מ-getMaxAmplitude) */
  level: number;
  segments: NativeSegmentInfo[];
}

export interface BackgroundRecorderPlugin {
  checkPermissions(): Promise<{ microphone: string; notifications: string }>;
  requestPermissions(): Promise<{ microphone: string; notifications: string }>;
  start(options: {
    segmentSeconds: number;
    bitrate: number;
    sampleRate: number;
    notificationTitle: string;
    notificationText: string;
  }): Promise<{ sessionId: string }>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  /** עוצר, סוגר את המקטע האחרון ומחזיר את כל המקטעים של הסשן */
  stop(): Promise<{ sessionId: string; segments: NativeSegmentInfo[] }>;
  getStatus(): Promise<NativeStatus>;
  /** סשנים שנשארו בדיסק (למשל אחרי קריסה) */
  listSessions(): Promise<{ sessions: { sessionId: string; segments: NativeSegmentInfo[] }[] }>;
  deleteSession(options: { sessionId: string }): Promise<void>;
  addListener(event: 'segment', fn: (s: NativeSegmentInfo) => void): Promise<PluginListenerHandle>;
  addListener(event: 'error', fn: (e: { sessionId?: string; message: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'interrupted', fn: (e: { sessionId?: string; reason: string }) => void): Promise<PluginListenerHandle>;
}

export const BackgroundRecorder = registerPlugin<BackgroundRecorderPlugin>('BackgroundRecorder');
