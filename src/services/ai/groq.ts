import type { TranscriptSegment } from '../../db/db';
import { ApiError, friendlyNetworkError, withRetry } from './http';

/**
 * Groq — חלופה חינמית (שכבה חינמית עם מפתח מ-console.groq.com, ללא כרטיס אשראי).
 * תמלול: Whisper large-v3 (תומך עברית, מחזיר חותמות זמן מדויקות). מגבלת קובץ: 25MB.
 * סיכום: Llama — טוב פחות בעברית מ-Gemini, ומוגבל באורך בשכבה החינמית.
 */
const BASE = 'https://api.groq.com/openai/v1';

async function toError(res: Response): Promise<ApiError> {
  const body = await res.json().catch(() => ({}));
  const msg: string = body?.error?.message ?? `שגיאה ${res.status}`;
  if (res.status === 401) return new ApiError('מפתח ה-Groq לא תקין. בדוק אותו במסך ההגדרות.', 401);
  const retry = Number(res.headers.get('retry-after'));
  const perDay = /per day|\bRPD\b|\bTPD\b|ASD/i.test(msg);
  return new ApiError(`Groq: ${msg}`, res.status, Number.isFinite(retry) && retry > 0 ? retry : undefined, perDay);
}

export async function groqTranscribe(o: {
  apiKey: string;
  model: string;
  blob: Blob;
  fileName: string;
  prompt?: string;
  signal?: AbortSignal;
  onStatus?: (t: string) => void;
}): Promise<TranscriptSegment[]> {
  return withRetry(
    async () => {
      const fd = new FormData();
      fd.append('file', o.blob, o.fileName);
      fd.append('model', o.model || 'whisper-large-v3');
      fd.append('language', 'he');
      fd.append('response_format', 'verbose_json');
      fd.append('temperature', '0');
      if (o.prompt) fd.append('prompt', o.prompt.slice(0, 800));
      let res: Response;
      try {
        res = await fetch(`${BASE}/audio/transcriptions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${o.apiKey.trim()}` },
          body: fd,
          signal: o.signal,
        });
      } catch (e) {
        throw friendlyNetworkError(e);
      }
      if (!res.ok) throw await toError(res);
      const body = await res.json();
      const segs: { start: number; text: string }[] = body.segments ?? [];
      if (!segs.length && body.text) return [{ start: 0, text: String(body.text).trim() }];
      return segs.map((s) => ({ start: Number(s.start) || 0, text: String(s.text).trim() })).filter((s) => s.text);
    },
    { signal: o.signal, onWait: (s) => o.onStatus?.(`Groq עמוס, מנסה שוב בעוד ${Math.round(s)} שניות...`) },
  );
}

export async function groqChat(o: {
  apiKey: string;
  model: string;
  system: string;
  user: string;
  signal?: AbortSignal;
  onStatus?: (t: string) => void;
}): Promise<string> {
  return withRetry(
    async () => {
      let res: Response;
      try {
        res = await fetch(`${BASE}/chat/completions`, {
          method: 'POST',
          signal: o.signal,
          headers: { Authorization: `Bearer ${o.apiKey.trim()}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: o.model || 'llama-3.3-70b-versatile',
            temperature: 0.3,
            messages: [
              { role: 'system', content: o.system },
              { role: 'user', content: o.user },
            ],
          }),
        });
      } catch (e) {
        throw friendlyNetworkError(e);
      }
      if (!res.ok) throw await toError(res);
      const body = await res.json();
      return String(body.choices?.[0]?.message?.content ?? '');
    },
    { signal: o.signal, onWait: (s) => o.onStatus?.(`Groq עמוס, מנסה שוב בעוד ${Math.round(s)} שניות...`) },
  );
}

export async function testGroqKey(apiKey: string) {
  try {
    const res = await fetch(`${BASE}/models`, { headers: { Authorization: `Bearer ${apiKey.trim()}` } });
    if (!res.ok) throw await toError(res);
    return { ok: true, message: 'המפתח עובד' };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}
