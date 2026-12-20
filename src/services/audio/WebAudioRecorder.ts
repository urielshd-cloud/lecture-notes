import type {
  AudioRecorderService,
  RecorderCallbacks,
  RecorderOptions,
  RecorderState,
} from './AudioRecorderService';

/** פורמטים מועדפים: Opus ב-WebM הוא החסכוני ביותר לדיבור (כ-15MB לשעה ב-32kbps) */
const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm'];

/** כל כמה זמן נמסר נתח ביניים לשמירה (מילישניות) */
const TIMESLICE_MS = 5000;

/**
 * הקלטה בדפדפן עם MediaRecorder.
 * כל מקטע (ברירת מחדל 10 דקות) הוא MediaRecorder נפרד על אותו זרם מיקרופון,
 * ולכן כל מקטע הוא קובץ שלם עם כותרת משלו שאפשר לנגן ולתמלל בנפרד.
 */
export class WebAudioRecorder implements AudioRecorderService {
  readonly kind = 'web' as const;
  readonly supportsBackground = false;

  private stream?: MediaStream;
  private recorder?: MediaRecorder;
  private mimeType = '';
  private options?: RecorderOptions;
  private cb?: RecorderCallbacks;
  private state: RecorderState = 'idle';
  private segmentIndex = 0;
  private segmentParts: Blob[] = [];
  private segmentActiveMs = 0;
  private closedDurations = new Map<number, number>();
  private activeSince = 0;
  private totalBeforeSegmentMs = 0;
  private rotateTimer?: number;
  private audioCtx?: AudioContext;
  private analyser?: AnalyserNode;
  private levelBuf?: Uint8Array<ArrayBuffer>;
  private pendingSegment: Promise<void> = Promise.resolve();
  private wakeLock?: { release(): Promise<void> } | null;

  async isSupported() {
    return typeof window !== 'undefined' && 'MediaRecorder' in window && !!navigator.mediaDevices?.getUserMedia;
  }

  async requestPermissions() {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
      return true;
    } catch {
      return false;
    }
  }

  async start(options: RecorderOptions, callbacks: RecorderCallbacks) {
    if (this.state !== 'idle') throw new Error('ההקלטה כבר פעילה');
    this.options = options;
    this.cb = callbacks;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    this.mimeType = MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
    this.setupMeter();
    this.segmentIndex = 0;
    this.totalBeforeSegmentMs = 0;
    this.state = 'recording';
    this.stream.getAudioTracks()[0]?.addEventListener('ended', () => {
      if (this.state !== 'idle') {
        this.cb?.onInterrupted?.('המיקרופון נותק, ההקלטה נעצרה. מה שהוקלט נשמר.');
        this.cb?.onStopped?.();
      }
    });
    this.startSegment();
    void this.acquireWakeLock();
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  private onVisibility = () => {
    if (document.visibilityState === 'visible' && this.state !== 'idle') void this.acquireWakeLock();
  };

  private async acquireWakeLock() {
    try {
      const nav = navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } };
      const keep = JSON.parse(localStorage.getItem('lecture-notes.settings.v1') || '{}').keepScreenOn ?? true;
      if (keep && nav.wakeLock) this.wakeLock = await nav.wakeLock.request('screen');
    } catch {
      /* לא נתמך */
    }
  }

  private setupMeter() {
    try {
      this.audioCtx = new AudioContext();
      const src = this.audioCtx.createMediaStreamSource(this.stream!);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 512;
      src.connect(this.analyser);
      this.levelBuf = new Uint8Array(new ArrayBuffer(this.analyser.fftSize));
      if (this.audioCtx.state === 'suspended') void this.audioCtx.resume();
    } catch {
      /* המד אינו קריטי */
    }
  }

  private startSegment() {
    const rec = new MediaRecorder(this.stream!, {
      ...(this.mimeType ? { mimeType: this.mimeType } : {}),
      audioBitsPerSecond: this.options!.bitrate,
    });
    this.recorder = rec;
    this.segmentParts = [];
    let seq = 0; // מונה לכל מקטע בנפרד: הנתח האחרון של מקטע קודם מגיע אחרי שהחדש כבר התחיל
    this.segmentActiveMs = 0;
    this.activeSince = performance.now();
    const segIndex = this.segmentIndex;
    const mime = rec.mimeType || this.mimeType || 'audio/webm';

    rec.ondataavailable = (e) => {
      if (!e.data || e.data.size === 0) return;
      parts.push(e.data);
      void this.cb?.onChunk?.({ segmentIndex: segIndex, seq: seq++, blob: e.data, mimeType: mime });
    };
    rec.onerror = (e) => this.cb?.onError?.(new Error(String((e as ErrorEvent).message || 'שגיאת הקלטה')));

    const parts = this.segmentParts;
    const done = new Promise<void>((resolve) => {
      rec.onstop = async () => {
        const blob = new Blob(parts, { type: mime });
        const durationSec = (this.closedDurations.get(segIndex) ?? 0) / 1000;
        if (blob.size > 0) {
          try {
            await this.cb?.onSegment({ segmentIndex: segIndex, blob, mimeType: mime, durationSec });
          } catch (err) {
            this.cb?.onError?.(err as Error);
          }
        }
        resolve();
      };
    });
    this.pendingSegment = this.pendingSegment.then(() => done);
    rec.start(TIMESLICE_MS);
    this.scheduleRotate();
  }

  private scheduleRotate() {
    window.clearTimeout(this.rotateTimer);
    const remaining = this.options!.segmentSeconds * 1000 - this.segmentActiveMs;
    this.rotateTimer = window.setTimeout(() => this.rotate(), Math.max(1000, remaining));
  }

  /** סוגר את המקטע הנוכחי ופותח חדש בלי לעצור את המיקרופון */
  private rotate() {
    if (this.state !== 'recording' || !this.recorder) return;
    this.segmentActiveMs += performance.now() - this.activeSince;
    if (this.segmentActiveMs < this.options!.segmentSeconds * 1000 - 500) {
      // הטיימר רץ מוקדם (למשל אחרי השהיה) — מתזמן מחדש
      this.activeSince = performance.now();
      this.scheduleRotate();
      return;
    }
    const old = this.recorder;
    this.closeSegmentClock();
    this.segmentIndex++;
    old.stop();
    this.startSegment();
  }

  /** רושם את משך המקטע הנוכחי ומוסיף אותו לסכום הכולל */
  private closeSegmentClock() {
    this.closedDurations.set(this.segmentIndex, this.segmentActiveMs);
    this.totalBeforeSegmentMs += this.segmentActiveMs;
    this.segmentActiveMs = 0;
  }

  async pause() {
    if (this.state !== 'recording' || !this.recorder) return;
    this.recorder.pause();
    this.segmentActiveMs += performance.now() - this.activeSince;
    window.clearTimeout(this.rotateTimer);
    this.state = 'paused';
  }

  async resume() {
    if (this.state !== 'paused' || !this.recorder) return;
    this.recorder.resume();
    this.activeSince = performance.now();
    this.state = 'recording';
    this.scheduleRotate();
  }

  async stop() {
    if (this.state === 'idle') return;
    window.clearTimeout(this.rotateTimer);
    if (this.state === 'recording') this.segmentActiveMs += performance.now() - this.activeSince;
    this.state = 'idle';
    this.closeSegmentClock();
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    await this.pendingSegment;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = undefined;
    this.recorder = undefined;
    try {
      await this.audioCtx?.close();
    } catch {
      /* ignore */
    }
    this.audioCtx = undefined;
    document.removeEventListener('visibilitychange', this.onVisibility);
    try {
      await this.wakeLock?.release();
    } catch {
      /* ignore */
    }
    this.wakeLock = null;
  }

  getState() {
    return this.state;
  }

  getElapsedMs() {
    const current = this.state === 'recording' ? performance.now() - this.activeSince : 0;
    return this.totalBeforeSegmentMs + this.segmentActiveMs + current;
  }

  getLevel() {
    if (!this.analyser || !this.levelBuf || this.state !== 'recording') return 0;
    this.analyser.getByteTimeDomainData(this.levelBuf);
    let sum = 0;
    for (const v of this.levelBuf) {
      const x = (v - 128) / 128;
      sum += x * x;
    }
    return Math.min(1, Math.sqrt(sum / this.levelBuf.length) * 3);
  }
}
