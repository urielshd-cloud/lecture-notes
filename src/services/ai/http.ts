/** עזרי רשת משותפים: ניסיונות חוזרים עם המתנה, והודעות שגיאה בעברית */

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public retryAfterSec?: number,
    public quotaExhausted = false,
    public modelUnavailable = false,
  ) {
    super(message);
  }
}

export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('בוטל', 'AbortError'));
    const onAbort = () => {
      clearTimeout(t);
      reject(new DOMException('בוטל', 'AbortError'));
    };
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });

/**
 * מריץ פעולה עם ניסיונות חוזרים על שגיאות זמניות (429 עומס רגעי, 500/503, ניתוק רשת).
 * שגיאת מכסה יומית או מודל שלא קיים — לא מנסים שוב (מטופל ברמה מעל).
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: { tries?: number; signal?: AbortSignal; onWait?: (sec: number) => void } = {},
): Promise<T> {
  const tries = opts.tries ?? 5;
  let lastErr: unknown;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      if ((e as Error).name === 'AbortError') throw e;
      const api = e instanceof ApiError ? e : null;
      const transient = !api || api.status === 429 || api.status >= 500 || api.status === 408;
      if (!transient || api?.quotaExhausted || api?.modelUnavailable || attempt === tries - 1) throw e;
      const wait = Math.min(90, api?.retryAfterSec ?? 4 * 2 ** attempt);
      opts.onWait?.(wait);
      await sleep(wait * 1000, opts.signal);
    }
  }
  throw lastErr;
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export function friendlyNetworkError(e: unknown): Error {
  if (e instanceof ApiError) return e;
  if ((e as Error)?.name === 'AbortError') return e as Error;
  if (!navigator.onLine) return new Error('אין חיבור לאינטרנט. ההקלטה שמורה — אפשר להמשיך את העיבוד כשתהיה רשת.');
  return new Error(`תקלת רשת: ${(e as Error)?.message ?? e}`);
}
