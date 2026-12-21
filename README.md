# מחברת הרצאות

אפליקציה לתמלול וסיכום אוטומטי של שיעורים והרצאות אקדמיות, בעברית עם מונחים באנגלית ונוסחאות.
אפליקציית רשת (PWA) ב-React + Tailwind, מוכנה לאנדרואיד בעזרת Capacitor — **הכל בחינם**.

## מה יש בה
- **קורסים:** תיקייה לכל קורס, רשימת שיעורים, סטטוס לכל שיעור.
- **הקלטה ארוכה:** טיימר, מד עוצמה, השהיה. נשמרת במכשיר במקטעים של 10 דקות ובנתחים כל 5 שניות, כך שסגירה פתאומית לא מוחקת את ההקלטה (שחזור אוטומטי בפתיחה הבאה).
  - בדפדפן: MediaRecorder (Opus/WebM, 32kbps ≈ 15MB לשעה). המסך צריך להישאר דלוק.
  - באנדרואיד (APK): שירות רקע עם התראה קבועה — ממשיך להקליט עם מסך כבוי. ראה [docs/ANDROID.md](docs/ANDROID.md).
- **העלאת קובץ:** כל פורמט נפוץ (m4a, mp3, wav, ogg, opus, amr, 3gp, aac, flac, webm), גם של שעתיים, גם כמה קבצים לשיעור אחד.
- **עיבוד אוטומטי בסיום:** ממתין → מתמלל → מסכם → הושלם.
  1. הכנה: ffmpeg.wasm (בתוך הדפדפן) ממיר ל-MP3 מונו 16kHz וחותך לקטעים של 10 דקות (~2.4MB, הרבה מתחת ל-25MB).
  2. תמלול: Gemini (ברירת מחדל) או Groq Whisper. כל קטע נשמר בנפרד — אחרי ניתוק או סגירה ממשיכים מאותה נקודה.
  3. סיכום הנדסי מובנה: נושא, הגדרות ומושגים, משפטים ותנאים, הוכחות ודרכי פתרון, דוגמאות, נוסחאות, נקודות לחזרה — עם הפניות לזמן בהקלטה. אפשר לצרף צילומי לוח.
- **מסך שיעור:** שלוש לשוניות — סיכום, תמלול עם חותמות זמן (לחיצה מנגנת מאותה נקודה), תמונות לוח. העתקה, ייצוא Markdown וטקסט, עריכת הסיכום, סיכום מחדש.
- **עברית ו-BiDi:** כל הממשק מימין לשמאל; נוסחאות KaTeX ומונחים באנגלית מבודדים ולא שוברים את השורה.
- **מפתחות:** במסך ההגדרות בלבד (נשמרים במכשיר), לא בקוד. לפיתוח אפשר `.env.local` (ראה `.env.example`).

## מנוע התמלול והסיכום — למה Gemini
- **Gemini API** — שכבה חינמית עם מפתח מ-[Google AI Studio](https://aistudio.google.com/apikey), בלי כרטיס אשראי. מבין עברית, מונחים באנגלית ונוסחאות שנאמרות בעל פה, ומקבל גם תמונות לוח. האפליקציה בוחרת לבד מודל חינמי זמין, ועוברת למודל אחר אם המכסה היומית של אחד נגמרה.
- **Groq** (לא חובה) — Whisper large-v3 חינמי, חותמות זמן מדויקות. דורש פתיחת חשבון.
- **ידני** — העתקת הבקשה לצ'אט (Claude/Gemini/ChatGPT) והדבקת התשובה.
- שים לב: בשכבה החינמית של Gemini, Google רשאית להשתמש בתוכן לשיפור השירות.

## הרצה ופיתוח
```bash
npm install          # מעתיק גם את ffmpeg.wasm ל-public/ffmpeg
npm run dev          # שרת פיתוח
npm run build        # בנייה ל-dist/
```

## פריסה
- **GitHub Pages:** ה-workflow `pages.yml` בונה ודוחף לענף `gh-pages` בכל עדכון. בחשבון חינמי: הריפו ציבורי, ו-Settings → Pages → Source: Deploy from a branch → `gh-pages`. הכתובת: https://urielshd-cloud.github.io/lecture-notes/
- **כל אחסון סטטי:** תוכן `dist/` (או ה-artifact `lecture-notes-web` מ-Actions) אפשר לגרור ל-Netlify Drop.
- **אנדרואיד:** ה-workflow `android-apk.yml` בונה APK בכל דחיפה — Actions → הריצה האחרונה → `lecture-notes-apk`.

## מבנה
```
src/
  services/audio/   AudioRecorderService (ממשק), WebAudioRecorder, NativeAudioRecorder, audioPrep (ffmpeg)
  services/ai/      gemini, groq, prompts, providers
  services/         pipeline (תמלול→סיכום), recordingController, settings, exporter
  db/               Dexie (IndexedDB): קורסים, שיעורים, שמע, תמונות
  pages/            Home, CoursePage, RecordPage, LecturePage, SettingsPage
android/            פרויקט Capacitor + תוסף BackgroundRecorder (Foreground Service)
```
