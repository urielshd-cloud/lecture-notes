/**
 * הגדרות האפליקציה — נשמרות ב-localStorage במכשיר בלבד.
 * מפתחות ה-API לא נמצאים בקוד: המשתמש מדביק אותם במסך ההגדרות.
 * (לפיתוח אפשר גם קובץ .env.local עם VITE_GEMINI_API_KEY / VITE_GROQ_API_KEY — ראה .env.example)
 */
export type TranscribeProvider = 'gemini' | 'groq';
export type SummaryProvider = 'gemini' | 'groq' | 'manual';

export interface Settings {
  geminiApiKey: string;
  groqApiKey: string;
  transcribeProvider: TranscribeProvider;
  summaryProvider: SummaryProvider;
  /** מודל Gemini לתמלול — ריק = אוטומטי (המודל החינמי הראשון שעובד) */
  geminiTranscribeModel: string;
  geminiSummaryModel: string;
  groqTranscribeModel: string;
  groqSummaryModel: string;
  /** אורך קטע לתמלול בדקות */
  chunkMinutes: number;
  /** אורך מקטע הקלטה בדקות */
  segmentMinutes: number;
  recordBitrate: number;
  /** לצרף את תמונות הלוח לבקשת הסיכום */
  includeImagesInSummary: boolean;
  /** להשאיר את המסך דלוק בזמן הקלטה בדפדפן */
  keepScreenOn: boolean;
  /** התחלת עיבוד אוטומטית בסיום הקלטה/העלאה */
  autoProcess: boolean;
  /** הערות קבועות לסיכום (למשל "תמיד להוסיף דוגמאות מספריות") */
  summaryExtraInstructions: string;
}

/** סדר הניסיון כשלא נבחר מודל — מודלים עם שכבה חינמית ב-Gemini API (דצמבר 2026) */
export const GEMINI_MODEL_CANDIDATES = [
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-flash-latest',
  'gemini-2.5-flash',
];

const env = import.meta.env as Record<string, string | undefined>;

export const DEFAULT_SETTINGS: Settings = {
  geminiApiKey: env.VITE_GEMINI_API_KEY ?? '',
  groqApiKey: env.VITE_GROQ_API_KEY ?? '',
  transcribeProvider: 'gemini',
  summaryProvider: 'gemini',
  geminiTranscribeModel: '',
  geminiSummaryModel: '',
  groqTranscribeModel: 'whisper-large-v3',
  groqSummaryModel: 'llama-3.3-70b-versatile',
  chunkMinutes: 10,
  segmentMinutes: 10,
  recordBitrate: 32000,
  includeImagesInSummary: true,
  keepScreenOn: true,
  autoProcess: true,
  summaryExtraInstructions: '',
};

const KEY = 'lecture-notes.settings.v1';
type Listener = (s: Settings) => void;
const listeners = new Set<Listener>();

export function getSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const next = { ...getSettings(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* אין גישה לאחסון */
  }
  listeners.forEach((l) => l(next));
  return next;
}

export function subscribeSettings(l: Listener) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function hasTranscribeKey(s = getSettings()) {
  return s.transcribeProvider === 'gemini' ? !!s.geminiApiKey.trim() : !!s.groqApiKey.trim();
}
