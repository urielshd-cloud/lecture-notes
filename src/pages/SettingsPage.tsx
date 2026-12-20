import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { listGeminiModels, testGeminiKey } from '../services/ai/gemini';
import { testGroqKey } from '../services/ai/groq';
import { getSettings, saveSettings, type Settings } from '../services/settings';
import { TopBar, toast } from '../components/ui';
import { APP_VERSION } from '../version';

export function SettingsPage() {
  const [s, setS] = useState<Settings>(getSettings);
  const [geminiMsg, setGeminiMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [groqMsg, setGroqMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [testing, setTesting] = useState(false);
  const [usage, setUsage] = useState('');

  useEffect(() => {
    navigator.storage?.estimate?.().then((e) => {
      if (e.usage != null) setUsage(`${(e.usage / 1024 / 1024).toFixed(0)}MB בשימוש${e.quota ? ` מתוך כ-${(e.quota / 1024 / 1024 / 1024).toFixed(1)}GB פנויים לאפליקציה` : ''}`);
    });
    if (s.geminiApiKey) listGeminiModels(s.geminiApiKey).then(setModels).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS(saveSettings({ [k]: v } as Partial<Settings>));

  async function testGemini() {
    setTesting(true);
    setGeminiMsg(null);
    const r = await testGeminiKey(s.geminiApiKey);
    setGeminiMsg({ ok: r.ok, text: r.message });
    if (r.models) setModels(r.models);
    setTesting(false);
  }

  return (
    <>
      <TopBar title="הגדרות" back="/" />
      <main className="max-w-2xl mx-auto px-4 pb-20 space-y-5 mt-4">
        <section className="card p-5 space-y-4">
          <h2 className="text-lg font-bold">מפתח Gemini (חינמי) — לתמלול ולסיכום</h2>
          <ol className="list-decimal pr-5 text-sm space-y-1 leading-relaxed text-ink-soft dark:text-slate-300">
            <li>פתח את <a className="underline font-semibold text-brand-700 dark:text-brand-100" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Google AI Studio</a> והתחבר עם חשבון Google.</li>
            <li>לחץ <b>Create API key</b> (בפעם הראשונה תתבקש לאשר את תנאי השימוש של Google).</li>
            <li>העתק את המפתח והדבק כאן. אין צורך בכרטיס אשראי — השכבה החינמית מספיקה לכמה שיעורים ביום.</li>
          </ol>
          <div>
            <label className="label" htmlFor="gemini-key">מפתח Gemini API</label>
            <input id="gemini-key" type="password" autoComplete="off" className="input" placeholder="AIza..." value={s.geminiApiKey} onChange={(e) => set('geminiApiKey', e.target.value.trim())} />
          </div>
          <button className="btn-primary w-full" disabled={!s.geminiApiKey || testing} onClick={testGemini}>{testing ? 'בודק...' : 'בדיקת המפתח'}</button>
          {geminiMsg && <p className={`text-sm font-medium ${geminiMsg.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}`} role="status">{geminiMsg.text}</p>}
          <p className="text-xs text-ink-soft dark:text-slate-400 leading-relaxed">
            המפתח נשמר רק במכשיר הזה. השמע והתמלול נשלחים ישירות ל-Google לעיבוד. שים לב: בשכבה החינמית Google רשאית להשתמש בתוכן לשיפור השירותים שלה.
          </p>
          <details className="text-sm">
            <summary className="cursor-pointer font-semibold">בחירת מודל (מתקדם)</summary>
            <div className="mt-3 grid gap-3">
              {(['geminiTranscribeModel', 'geminiSummaryModel'] as const).map((k) => (
                <div key={k}>
                  <label className="label" htmlFor={k}>{k === 'geminiTranscribeModel' ? 'מודל לתמלול' : 'מודל לסיכום'}</label>
                  <select id={k} className="input" value={s[k]} onChange={(e) => set(k, e.target.value)}>
                    <option value="">אוטומטי (המודל החינמי הטוב ביותר שזמין)</option>
                    {[...new Set([...models, ...(s[k] ? [s[k]] : [])])].map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                </div>
              ))}
              {!models.length && <p className="text-xs text-ink-soft">רשימת המודלים תופיע אחרי בדיקת המפתח.</p>}
            </div>
          </details>
        </section>

        <section className="card p-5 space-y-4">
          <h2 className="text-lg font-bold">מנוע עיבוד</h2>
          <div>
            <label className="label" htmlFor="tp">תמלול</label>
            <select id="tp" className="input" value={s.transcribeProvider} onChange={(e) => set('transcribeProvider', e.target.value as Settings['transcribeProvider'])}>
              <option value="gemini">Gemini (מומלץ, מבין נוסחאות ומונחים)</option>
              <option value="groq">Groq Whisper (חלופה חינמית, חותמות זמן מדויקות)</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="sp">סיכום</label>
            <select id="sp" className="input" value={s.summaryProvider} onChange={(e) => set('summaryProvider', e.target.value as Settings['summaryProvider'])}>
              <option value="gemini">Gemini (מומלץ, כולל תמונות לוח)</option>
              <option value="groq">Groq Llama (חלופה, לשיעורים קצרים)</option>
              <option value="manual">ידני — העתקה לצ'אט והדבקת התשובה</option>
            </select>
          </div>
          <details className="text-sm" open={s.transcribeProvider === 'groq' || s.summaryProvider === 'groq'}>
            <summary className="cursor-pointer font-semibold">מפתח Groq (לא חובה)</summary>
            <div className="mt-3 space-y-3">
              <p className="text-ink-soft dark:text-slate-300">מפתח חינמי מ-<a className="underline" href="https://console.groq.com/keys" target="_blank" rel="noreferrer">console.groq.com</a> (דורש פתיחת חשבון). מגבלה חינמית של כשעתיים שמע בשעה.</p>
              <input id="groq-key" type="password" autoComplete="off" className="input" placeholder="gsk_..." value={s.groqApiKey} onChange={(e) => set('groqApiKey', e.target.value.trim())} aria-label="מפתח Groq" />
              <button className="btn-soft w-full" disabled={!s.groqApiKey} onClick={async () => { const r = await testGroqKey(s.groqApiKey); setGroqMsg({ ok: r.ok, text: r.message }); }}>בדיקת מפתח Groq</button>
              {groqMsg && <p className={`text-sm ${groqMsg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{groqMsg.text}</p>}
            </div>
          </details>
        </section>

        <section className="card p-5 space-y-4">
          <h2 className="text-lg font-bold">סיכום</h2>
          <Toggle label="לצרף צילומי לוח לסיכום" checked={s.includeImagesInSummary} onChange={(v) => set('includeImagesInSummary', v)} />
          <Toggle label="להתחיל לתמלל ולסכם אוטומטית בסיום" checked={s.autoProcess} onChange={(v) => set('autoProcess', v)} />
          <div>
            <label className="label" htmlFor="extra">הנחיה קבועה לסיכום (לא חובה)</label>
            <textarea id="extra" className="input min-h-[80px] py-2" placeholder='למשל: "תמיד להוסיף דוגמה מספרית לכל משפט"' value={s.summaryExtraInstructions} onChange={(e) => set('summaryExtraInstructions', e.target.value)} />
          </div>
        </section>

        <section className="card p-5 space-y-4">
          <h2 className="text-lg font-bold">הקלטה</h2>
          {!Capacitor.isNativePlatform() && <Toggle label="להשאיר את המסך דלוק בזמן הקלטה" checked={s.keepScreenOn} onChange={(v) => set('keepScreenOn', v)} />}
          <NumberField label="איכות הקלטה (kbps)" value={s.recordBitrate / 1000} min={16} max={128} onChange={(v) => set('recordBitrate', v * 1000)} hint="32 מספיק לדיבור (כ-15MB לשעה)" />
          <NumberField label="שמירת מקטע כל (דקות)" value={s.segmentMinutes} min={2} max={30} onChange={(v) => set('segmentMinutes', v)} hint="מקטע קצר = פחות סיכון לאבד הקלטה אם האפליקציה נסגרת" />
          <NumberField label="אורך קטע לתמלול (דקות)" value={s.chunkMinutes} min={2} max={30} onChange={(v) => set('chunkMinutes', v)} hint="קטעים קצרים מדויקים יותר; כל קטע הוא בקשה אחת" />
        </section>

        <section className="text-center text-xs text-ink-soft dark:text-slate-500 space-y-1 pb-6">
          <p>{usage}</p>
          <p>מחברת הרצאות · גרסה {APP_VERSION}</p>
          <button className="underline" onClick={() => { localStorage.removeItem('lecture-notes.gemini.working-model'); toast('בחירת המודל אופסה'); }}>איפוס בחירת מודל אוטומטית</button>
        </section>
      </main>
    </>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-3 min-h-[44px] cursor-pointer">
      <span className="flex-1 font-medium">{label}</span>
      <input type="checkbox" className="w-6 h-6 accent-brand-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

function NumberField({ label, value, min, max, onChange, hint }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void; hint?: string }) {
  const id = label.replace(/\W/g, '');
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <input id={id} type="number" inputMode="numeric" className="input ltr-input w-32" min={min} max={max} value={value} onChange={(e) => { const v = Number(e.target.value); if (v >= min && v <= max) onChange(v); }} />
      {hint && <p className="text-xs text-ink-soft dark:text-slate-400 mt-1">{hint}</p>}
    </div>
  );
}
