import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import type {
  AudioRecorderService,
  RecorderCallbacks,
  RecorderOptions,
  RecorderState,
} from './AudioRecorderService';
import { BackgroundRecorder, type NativeSegmentInfo } from './nativePlugin';

/** קורא קובץ שהשירות הנייטיבי כתב, כ-Blob */
export async function readNativeFile(seg: NativeSegmentInfo): Promise<Blob> {
  const res = await fetch(Capacitor.convertFileSrc(seg.uri));
  if (!res.ok) throw new Error(`לא הצלחתי לקרוא את קובץ ההקלטה ${seg.index + 1}`);
  const buf = await res.blob();
  return new Blob([buf], { type: seg.mimeType || 'audio/aac' });
}

/**
 * הקלטה באנדרואיד דרך התוסף הנייטיבי BackgroundRecorder.
 * ההקלטה רצה בתוך Foreground Service עם התראה קבועה, ולכן ממשיכה גם כשהמסך כבוי.
 * כל מקטע שנסגר נקרא מהדיסק ונשמר ב-IndexedDB של האפליקציה.
 */
export class NativeAudioRecorder implements AudioRecorderService {
  readonly kind = 'native' as const;
  readonly supportsBackground = true;

  private state: RecorderState = 'idle';
  private cb?: RecorderCallbacks;
  private handles: PluginListenerHandle[] = [];
  private delivered = new Set<number>();
  private queue: Promise<void> = Promise.resolve();
  private elapsedMs = 0;
  private level = 0;
  private poll?: number;
  sessionId?: string;

  async isSupported() {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('BackgroundRecorder');
  }

  async requestPermissions() {
    const r = await BackgroundRecorder.requestPermissions();
    return r.microphone === 'granted';
  }

  /** המקטעים שהשירות דיווח עליהם בעצירה — כדי לוודא שכולם נשמרו לפני מחיקה מהדיסק */
  lastSegments: NativeSegmentInfo[] = [];

  private deliver(seg: NativeSegmentInfo) {
    // אירועים נשמרים עד שמאזינים — מתעלמים מאירועים של הקלטות קודמות
    if (!this.sessionId || seg.sessionId !== this.sessionId) return;
    if (this.delivered.has(seg.index)) return;
    this.delivered.add(seg.index);
    this.queue = this.queue.then(async () => {
      try {
        const blob = await readNativeFile(seg);
        await this.cb?.onSegment({
          segmentIndex: seg.index,
          blob,
          mimeType: seg.mimeType || 'audio/aac',
          durationSec: seg.durationMs / 1000,
        });
      } catch (e) {
        this.cb?.onError?.(e as Error);
      }
    });
  }

  private async listen() {
    this.handles.push(await BackgroundRecorder.addListener('segment', (s) => this.deliver(s)));
    this.handles.push(
      await BackgroundRecorder.addListener('error', (e) => {
        if (e.sessionId && e.sessionId !== this.sessionId) return;
        this.cb?.onError?.(new Error(e.message));
      }),
    );
    this.handles.push(
      await BackgroundRecorder.addListener('interrupted', (e) => {
        if (!this.sessionId || (e.sessionId && e.sessionId !== this.sessionId)) return;
        if (e.reason === 'silenced') {
          this.cb?.onInterrupted?.('אפליקציה אחרת תפסה את המיקרופון (למשל שיחה). ההקלטה ממשיכה ותחזור כשהמיקרופון יתפנה.');
          return;
        }
        this.cb?.onInterrupted?.(e.reason === 'stopped_from_notification' ? 'ההקלטה נעצרה מההתראה' : 'ההקלטה נעצרה בגלל שגיאה');
        if (this.state !== 'idle') this.cb?.onStopped?.();
      }),
    );
  }

  private startPolling() {
    window.clearInterval(this.poll);
    this.poll = window.setInterval(async () => {
      try {
        const s = await BackgroundRecorder.getStatus();
        if (this.state === 'idle') return;
        this.elapsedMs = s.elapsedMs;
        this.level = s.level;
        if (!s.recording) this.cb?.onStopped?.();
        else if (s.recording) this.state = s.paused ? 'paused' : 'recording';
      } catch {
        /* ignore */
      }
    }, 250);
  }

  /** מתחבר מחדש להקלטה שרצה ברקע כשהממשק נסגר ונפתח שוב */
  async attach(sessionId: string, callbacks: RecorderCallbacks, knownSegments: number[]) {
    this.cb = callbacks;
    this.delivered = new Set(knownSegments);
    this.sessionId = sessionId;
    await this.listen();
    const st = await BackgroundRecorder.getStatus();
    for (const s of st.segments) this.deliver(s);
    this.state = st.paused ? 'paused' : 'recording';
    this.elapsedMs = st.elapsedMs;
    this.startPolling();
  }

  async start(options: RecorderOptions, callbacks: RecorderCallbacks) {
    if (this.state !== 'idle') throw new Error('ההקלטה כבר פעילה');
    this.cb = callbacks;
    this.delivered.clear();
    const perm = await BackgroundRecorder.checkPermissions();
    if (perm.microphone !== 'granted' || perm.notifications !== 'granted') await BackgroundRecorder.requestPermissions();
    await this.listen();
    let r: { sessionId: string };
    try {
      r = await BackgroundRecorder.start({
        segmentSeconds: options.segmentSeconds,
        bitrate: options.bitrate,
        sampleRate: 16000,
        notificationTitle: options.notificationTitle,
        notificationText: options.notificationText,
      });
    } catch (e) {
      for (const h of this.handles) await h.remove();
      this.handles = [];
      const msg = (e as Error).message ?? '';
      if (/PERMISSION/i.test(msg)) throw new Error('אין הרשאה למיקרופון. אשר גישה למיקרופון בהגדרות האפליקציה.');
      throw e;
    }
    this.sessionId = r.sessionId;
    this.state = 'recording';
    this.startPolling();
  }

  async pause() {
    await BackgroundRecorder.pause();
    this.state = 'paused';
  }

  async resume() {
    await BackgroundRecorder.resume();
    this.state = 'recording';
  }

  async stop() {
    if (this.state === 'idle') return;
    this.state = 'idle';
    window.clearInterval(this.poll);
    try {
      const r = await BackgroundRecorder.stop();
      this.lastSegments = r.segments.filter((s) => s.sessionId === this.sessionId || !s.sessionId);
      for (const s of this.lastSegments) this.deliver({ ...s, sessionId: this.sessionId! });
    } catch (e) {
      this.cb?.onError?.(e as Error);
    }
    await this.queue;
    for (const h of this.handles) await h.remove();
    this.handles = [];
    this.level = 0;
  }

  getState() {
    return this.state;
  }
  getElapsedMs() {
    return this.elapsedMs;
  }
  getLevel() {
    return this.state === 'recording' ? this.level : 0;
  }
}
