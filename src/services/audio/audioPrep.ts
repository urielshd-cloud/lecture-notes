import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile } from '@ffmpeg/util';

/**
 * הכנת שמע לתמלול בעזרת ffmpeg.wasm (רץ כולו בתוך הדפדפן, בחינם, בלי שרת):
 *  - ממיר כל פורמט נפוץ (m4a, mp3, wav, ogg, opus, webm, amr, aac, flac, 3gp, mp4 ...)
 *    ל-MP3 מונו 16kHz ב-32kbps — כ-14MB לשעה, מתאים לדיבור.
 *  - חותך לקטעים באורך קבוע (ברירת מחדל 10 דקות, כ-2.4MB לקטע) — הרבה מתחת למגבלת 25MB.
 *  - ההמרה בקצב קבוע (CBR) מאפשרת לחשב את משך כל קטע לפי גודלו.
 */

export interface PreparedPiece {
  offsetSec: number;
  durationSec: number;
  blob: Blob;
  mimeType: string;
}

export interface PrepInput {
  blob: Blob;
  mimeType: string;
  /** משך ידוע מראש (למשל ממקטע הקלטה) — משמש כגיבוי */
  durationSec?: number;
  fileName?: string;
}

const OUT_BITRATE = 32000;

let ffmpegPromise: Promise<FFmpeg> | null = null;
let logListener: ((msg: string) => void) | null = null;

export function isFfmpegLoaded() {
  return ffmpegPromise !== null;
}

async function loadFfmpeg(onStatus?: (t: string) => void): Promise<FFmpeg> {
  if (!ffmpegPromise) {
    ffmpegPromise = (async () => {
      onStatus?.('טוען את מנוע עיבוד השמע (פעם ראשונה בלבד, כ-30MB)...');
      const ff = new FFmpeg();
      ff.on('log', ({ message }) => logListener?.(message));
      const base = new URL('ffmpeg/', document.baseURI).href;
      await ff.load({ coreURL: `${base}ffmpeg-core.js`, wasmURL: `${base}ffmpeg-core.wasm` });
      return ff;
    })().catch((e) => {
      ffmpegPromise = null;
      throw e;
    });
  }
  return ffmpegPromise;
}

function extFor(mime: string, name?: string) {
  const fromName = name?.match(/\.([a-z0-9]{2,5})$/i)?.[1];
  if (fromName) return fromName.toLowerCase();
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('ogg')) return 'ogg';
  if (mime === 'audio/aac' || mime.includes('adts')) return 'aac';
  if (mime.includes('mp4') || mime.includes('m4a') || mime.includes('aac')) return 'm4a';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('amr')) return 'amr';
  if (mime.includes('flac')) return 'flac';
  if (mime.includes('3gpp')) return '3gp';
  return 'bin';
}

function parseHms(s: string) {
  const m = s.match(/(\d+):(\d+):(\d+(?:\.\d+)?)/);
  return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : NaN;
}

/**
 * ממיר וחותך רשימת קבצים לקטעי MP3 רצופים עם זמן התחלה מצטבר.
 * onProgress מקבל טקסט קריא לתצוגה.
 */
export async function prepareAudio(
  inputs: PrepInput[],
  chunkSec: number,
  onProgress?: (text: string, fraction?: number) => void,
  signal?: AbortSignal,
): Promise<PreparedPiece[]> {
  const ff = await loadFfmpeg((t) => onProgress?.(t));
  // עצירה באמצע ההמרה: עוצרים את ה-worker וטוענים מחדש בפעם הבאה
  const onAbort = () => {
    try {
      ff.terminate();
    } catch {
      /* ignore */
    }
    ffmpegPromise = null;
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    return await prepareWith(ff, inputs, chunkSec, onProgress, signal);
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

async function prepareWith(
  ff: FFmpeg,
  inputs: PrepInput[],
  chunkSec: number,
  onProgress?: (text: string, fraction?: number) => void,
  signal?: AbortSignal,
): Promise<PreparedPiece[]> {
  const pieces: PreparedPiece[] = [];
  let offset = 0;

  for (let i = 0; i < inputs.length; i++) {
    if (signal?.aborted) throw new DOMException('בוטל', 'AbortError');
    const input = inputs[i];
    const inName = `in_${i}.${extFor(input.mimeType, input.fileName)}`;
    const label = inputs.length > 1 ? `קובץ ${i + 1} מתוך ${inputs.length}` : 'הקובץ';
    onProgress?.(`ממיר את ${label}...`);
    await ff.writeFile(inName, await fetchFile(input.blob));

    let totalSec = input.durationSec ?? NaN;
    logListener = (msg) => {
      const d = msg.match(/Duration:\s*(\d+:\d+:\d+(?:\.\d+)?)/);
      if (d && !Number.isFinite(totalSec)) totalSec = parseHms(d[1]);
      const t = msg.match(/time=\s*(\d+:\d+:\d+(?:\.\d+)?)/);
      if (t) {
        const sec = parseHms(t[1]);
        const frac = Number.isFinite(totalSec) && totalSec > 0 ? Math.min(1, sec / totalSec) : undefined;
        onProgress?.(`ממיר את ${label}: ${fmt(sec)}${Number.isFinite(totalSec) ? ` מתוך ${fmt(totalSec)}` : ''}`, frac);
      }
    };

    const pattern = `out_${i}_%03d.mp3`;
    const code = await ff.exec([
      '-hide_banner',
      '-i', inName,
      '-vn', '-ac', '1', '-ar', '16000',
      '-c:a', 'libmp3lame', '-b:a', '32k',
      '-f', 'segment', '-segment_time', String(chunkSec), '-reset_timestamps', '1',
      pattern,
    ]);
    logListener = null;
    await ff.deleteFile(inName).catch(() => undefined);

    const files = (await ff.listDir('/'))
      .filter((f) => !f.isDir && f.name.startsWith(`out_${i}_`) && f.name.endsWith('.mp3'))
      .map((f) => f.name)
      .sort();
    if (code !== 0 && files.length === 0) {
      throw new Error(`לא הצלחתי לקרוא את ${label}. ייתכן שהפורמט לא נתמך או שהקובץ פגום.`);
    }

    for (const name of files) {
      const data = (await ff.readFile(name)) as Uint8Array;
      await ff.deleteFile(name).catch(() => undefined);
      // קצב קבוע: משך = גודל * 8 / קצב (מדויק עד כדי חלקי שנייה)
      const durationSec = (data.byteLength * 8) / OUT_BITRATE;
      const blob = new Blob([data.slice().buffer as ArrayBuffer], { type: 'audio/mpeg' });
      const prev = pieces[pieces.length - 1];
      if (durationSec < 30 && prev) {
        // שארית קצרה (למשל 0.6 שניות בסוף מקטע) — מצרפים לקטע הקודם במקום לבזבז בקשה.
        // MP3 בקצב קבוע אפשר לחבר פשוט ברצף בייטים.
        prev.blob = new Blob([prev.blob, blob], { type: 'audio/mpeg' });
        prev.durationSec += durationSec;
      } else if (durationSec >= 0.5) {
        pieces.push({ offsetSec: offset, durationSec, blob, mimeType: 'audio/mpeg' });
      }
      offset += durationSec;
    }
  }
  return pieces;
}

/** מנסה להחזיר את משך הקובץ בלי ffmpeg (לתצוגה בלבד) */
export function probeDuration(blob: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const a = new Audio();
    a.preload = 'metadata';
    const done = (v: number) => {
      URL.revokeObjectURL(url);
      resolve(v);
    };
    a.onloadedmetadata = () => {
      if (Number.isFinite(a.duration)) done(a.duration);
      else {
        // webm של MediaRecorder: הדפדפן לא יודע את המשך עד שמגיעים לסוף
        a.currentTime = 1e7;
        a.ontimeupdate = () => {
          a.ontimeupdate = null;
          done(Number.isFinite(a.duration) ? a.duration : 0);
        };
      }
    };
    a.onerror = () => done(0);
    setTimeout(() => done(0), 8000);
    a.src = url;
  });
}

export function fmt(sec: number) {
  if (!Number.isFinite(sec)) return '--:--';
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
