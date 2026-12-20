import { GEMINI_MODEL_CANDIDATES } from '../settings';
import { ApiError, blobToBase64, friendlyNetworkError, withRetry } from './http';

/**
 * Google Gemini API — שכבה חינמית עם מפתח מ-Google AI Studio (ללא כרטיס אשראי).
 * הקריאות יוצאות ישירות מהמכשיר ל-Google; אין שרת ביניים.
 */
const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const WORKING_MODEL_KEY = 'lecture-notes.gemini.working-model';

type Part = { text: string } | { inlineData: { mimeType: string; data: string } };

interface GenOptions {
  apiKey: string;
  /** מודל מבוקש; ריק = בחירה אוטומטית מתוך רשימת המודלים החינמיים */
  model?: string;
  parts: Part[];
  systemInstruction?: string;
  json?: { schema: object };
  temperature?: number;
  maxOutputTokens?: number;
  signal?: AbortSignal;
  onStatus?: (t: string) => void;
}

async function callOnce(model: string, o: GenOptions): Promise<{ text: string; finishReason?: string }> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      signal: o.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': o.apiKey.trim() },
      body: JSON.stringify({
        ...(o.systemInstruction ? { systemInstruction: { parts: [{ text: o.systemInstruction }] } } : {}),
        contents: [{ role: 'user', parts: o.parts }],
        generationConfig: {
          temperature: o.temperature ?? 0.2,
          ...(o.maxOutputTokens ? { maxOutputTokens: o.maxOutputTokens } : {}),
          ...(o.json ? { responseMimeType: 'application/json', responseSchema: o.json.schema } : {}),
        },
      }),
    });
  } catch (e) {
    throw friendlyNetworkError(e);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw toApiError(res.status, body, model);
  const cand = body?.candidates?.[0];
  const text = (cand?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join('');
  if (!text && cand?.finishReason && cand.finishReason !== 'STOP') {
    throw new ApiError(`המודל לא החזיר תשובה (${cand.finishReason})`, 422);
  }
  if (!text && body?.promptFeedback?.blockReason) {
    throw new ApiError(`הבקשה נחסמה על ידי Gemini (${body.promptFeedback.blockReason})`, 422);
  }
  return { text, finishReason: cand?.finishReason };
}

function toApiError(status: number, body: any, model: string): ApiError {
  const msg: string = body?.error?.message ?? `שגיאה ${status}`;
  const details: any[] = body?.error?.details ?? [];
  const retry = details.find((d) => String(d['@type']).includes('RetryInfo'))?.retryDelay as string | undefined;
  const retryAfterSec = retry ? parseFloat(retry) : undefined;
  const quotaFailure = details.find((d) => String(d['@type']).includes('QuotaFailure'));
  const perDay = /PerDay/i.test(JSON.stringify(quotaFailure ?? '')) || /limit:\s*0\b|per day|PerDay/i.test(msg);
  if (status === 400 && /api key not valid|API_KEY_INVALID/i.test(msg)) {
    return new ApiError('מפתח ה-Gemini לא תקין. בדוק אותו במסך ההגדרות.', 400);
  }
  if (status === 403) return new ApiError(`אין הרשאה ל-Gemini API: ${msg}`, 403);
  if (status === 404 || (status === 400 && /not found|not supported|is not available/i.test(msg))) {
    return new ApiError(`המודל ${model} לא זמין`, status, undefined, false, true);
  }
  if (status === 429) {
    return new ApiError(
      perDay ? `המכסה החינמית היומית של ${model} נגמרה` : `יותר מדי בקשות ל-Gemini, ממתין...`,
      429,
      retryAfterSec,
      !!perDay,
    );
  }
  return new ApiError(`Gemini: ${msg}`, status, retryAfterSec);
}

/** מפעיל את הבקשה, ואם המודל לא זמין או שהמכסה החינמית שלו נגמרה — עובר למודל החינמי הבא */
export async function geminiGenerate(o: GenOptions): Promise<{ text: string; model: string; finishReason?: string }> {
  const remembered = localStorage.getItem(WORKING_MODEL_KEY);
  const order = o.model?.trim()
    ? [o.model.trim()]
    : [...new Set([...(remembered ? [remembered] : []), ...GEMINI_MODEL_CANDIDATES])];
  let lastErr: unknown;
  for (const model of order) {
    try {
      const r = await withRetry(() => callOnce(model, o), {
        signal: o.signal,
        onWait: (s) => o.onStatus?.(`Gemini עמוס, מנסה שוב בעוד ${Math.round(s)} שניות...`),
      });
      if (!o.model?.trim()) localStorage.setItem(WORKING_MODEL_KEY, model);
      return { ...r, model };
    } catch (e) {
      lastErr = e;
      if (e instanceof ApiError && (e.modelUnavailable || e.quotaExhausted) && !o.model?.trim()) {
        o.onStatus?.(`${e.message}, עובר למודל אחר...`);
        if (remembered === model) localStorage.removeItem(WORKING_MODEL_KEY);
        continue;
      }
      throw e;
    }
  }
  if (lastErr instanceof ApiError && lastErr.quotaExhausted) {
    throw new ApiError('המכסה החינמית היומית של Gemini נגמרה בכל המודלים. אפשר להמשיך מחר, או לעבור ל-Groq בהגדרות.', 429);
  }
  throw lastErr;
}

export async function geminiInlineAudio(blob: Blob, mimeType: string): Promise<Part> {
  return { inlineData: { mimeType, data: await blobToBase64(blob) } };
}

/** רשימת המודלים שהמפתח רואה (לבחירה במסך ההגדרות) */
export async function listGeminiModels(apiKey: string): Promise<string[]> {
  const res = await fetch(`${BASE}/models?pageSize=200`, { headers: { 'x-goog-api-key': apiKey.trim() } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw toApiError(res.status, body, '');
  return (body.models ?? [])
    .filter((m: any) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
    .map((m: any) => String(m.name).replace(/^models\//, ''))
    .filter((n: string) => /gemini/i.test(n) && !/tts|image|live|embedding|veo|imagen/i.test(n));
}

/** בדיקת מפתח מהירה */
export async function testGeminiKey(apiKey: string): Promise<{ ok: boolean; message: string; models?: string[] }> {
  try {
    const models = await listGeminiModels(apiKey);
    const r = await geminiGenerate({ apiKey, parts: [{ text: 'ענה במילה אחת: שלום' }], maxOutputTokens: 50 });
    return { ok: true, message: `המפתח עובד (מודל: ${r.model})`, models };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}
