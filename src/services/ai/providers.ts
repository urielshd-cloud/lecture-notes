import type { TranscriptSegment } from '../../db/db';
import { fmt } from '../audio/audioPrep';
import type { Settings } from '../settings';
import { geminiGenerate, geminiInlineAudio } from './gemini';
import { groqChat, groqTranscribe } from './groq';
import { summaryPrompt, SUMMARY_SYSTEM, TRANSCRIPT_SCHEMA, transcribePrompt } from './prompts';
import { blobToBase64 } from './http';

export interface TranscribeChunkInput {
  blob: Blob;
  mimeType: string;
  durationSec: number;
  partIndex: number;
  partCount: number;
  courseName: string;
  lectureTitle: string;
}

/** מנתח JSON של תמלול; אם התשובה נקטעה באמצע — מציל את מה שאפשר */
export function parseTranscriptJson(text: string): TranscriptSegment[] {
  const clean = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try {
    const arr = JSON.parse(clean);
    if (Array.isArray(arr)) return arr.map((x) => ({ start: Number(x.start) || 0, text: String(x.text ?? '').trim() })).filter((x) => x.text);
  } catch {
    /* ממשיכים לחילוץ חלקי */
  }
  const out: TranscriptSegment[] = [];
  const re = /\{\s*"start"\s*:\s*([\d.]+)\s*,\s*"text"\s*:\s*"((?:[^"\\]|\\.)*)"\s*\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean))) {
    try {
      out.push({ start: Number(m[1]), text: JSON.parse(`"${m[2]}"`) });
    } catch {
      /* skip */
    }
  }
  if (!out.length && clean && !clean.startsWith('[')) return [{ start: 0, text: clean }];
  return out;
}

/** מחזיר פסקאות תמלול עם זמן ביחס לתחילת הקטע */
export async function transcribeChunk(
  s: Settings,
  input: TranscribeChunkInput,
  signal?: AbortSignal,
  onStatus?: (t: string) => void,
): Promise<{ segments: TranscriptSegment[]; model: string }> {
  if (s.transcribeProvider === 'groq') {
    if (!s.groqApiKey.trim()) throw new Error('חסר מפתח Groq במסך ההגדרות');
    const segments = await groqTranscribe({
      apiKey: s.groqApiKey,
      model: s.groqTranscribeModel,
      blob: input.blob,
      fileName: `part${input.partIndex + 1}.mp3`,
      prompt: `שיעור בקורס ${input.courseName}: ${input.lectureTitle}.`,
      signal,
      onStatus,
    });
    return { segments, model: s.groqTranscribeModel };
  }
  if (!s.geminiApiKey.trim()) throw new Error('חסר מפתח Gemini במסך ההגדרות');
  const audioPart = await geminiInlineAudio(input.blob, input.mimeType);
  const r = await geminiGenerate({
    apiKey: s.geminiApiKey,
    model: s.geminiTranscribeModel,
    parts: [audioPart, { text: transcribePrompt(input) }],
    json: { schema: TRANSCRIPT_SCHEMA },
    temperature: 0,
    maxOutputTokens: 32768,
    signal,
    onStatus,
  });
  const segments = parseTranscriptJson(r.text)
    .map((x) => ({ ...x, start: Math.max(0, Math.min(input.durationSec, x.start)) }))
    .sort((a, b) => a.start - b.start);
  if (r.finishReason === 'MAX_TOKENS') {
    const last = segments[segments.length - 1]?.start ?? 0;
    segments.push({ start: last, text: '[התמלול של קטע זה נקטע כאן בגלל מגבלת אורך. אפשר להקטין את "אורך קטע לתמלול" בהגדרות ולתמלל מחדש.]' });
  }
  return { segments, model: r.model };
}

export function transcriptToText(segments: TranscriptSegment[]) {
  return segments.map((x) => `[${fmt(x.start)}] ${x.text}`).join('\n');
}

export interface SummaryInput {
  courseName: string;
  lectureTitle: string;
  dateText: string;
  transcript: TranscriptSegment[];
  images: Blob[];
}

export function buildSummaryPrompt(s: Settings, input: SummaryInput, imageCount: number) {
  return summaryPrompt({
    courseName: input.courseName,
    lectureTitle: input.lectureTitle,
    dateText: input.dateText,
    transcript: transcriptToText(input.transcript),
    imageCount,
    extra: s.summaryExtraInstructions.trim(),
  });
}

/** הכנת תמונה לשליחה: הקטנה ל-1600px לכל היותר ודחיסה ל-JPEG */
async function shrinkImage(blob: Blob): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise<Blob>((res) => c.toBlob((b) => res(b ?? blob), 'image/jpeg', 0.82));
  } catch {
    return blob;
  }
}

export async function summarize(
  s: Settings,
  input: SummaryInput,
  signal?: AbortSignal,
  onStatus?: (t: string) => void,
): Promise<{ markdown: string; model: string }> {
  if (s.summaryProvider === 'groq') {
    if (!s.groqApiKey.trim()) throw new Error('חסר מפתח Groq במסך ההגדרות');
    const md = await groqChat({
      apiKey: s.groqApiKey,
      model: s.groqSummaryModel,
      system: SUMMARY_SYSTEM,
      user: buildSummaryPrompt(s, input, 0),
      signal,
      onStatus,
    });
    return { markdown: md, model: s.groqSummaryModel };
  }
  if (!s.geminiApiKey.trim()) throw new Error('חסר מפתח Gemini במסך ההגדרות');
  const images = s.includeImagesInSummary ? input.images.slice(0, 12) : [];
  const imageParts = await Promise.all(
    images.map(async (b) => {
      const small = await shrinkImage(b);
      return { inlineData: { mimeType: small.type || 'image/jpeg', data: await blobToBase64(small) } };
    }),
  );
  const r = await geminiGenerate({
    apiKey: s.geminiApiKey,
    model: s.geminiSummaryModel,
    systemInstruction: SUMMARY_SYSTEM,
    parts: [...imageParts, { text: buildSummaryPrompt(s, input, imageParts.length) }],
    temperature: 0.3,
    maxOutputTokens: 32768,
    signal,
    onStatus,
  });
  let markdown = r.text.replace(/^```(?:markdown|md)?\s*|\s*```$/g, '').trim();
  if (r.finishReason === 'MAX_TOKENS') markdown += '\n\n> הסיכום נקטע באמצע בגלל מגבלת אורך. אפשר לבחור "סכם מחדש" בתפריט ⋮.';
  return { markdown, model: r.model };
}
