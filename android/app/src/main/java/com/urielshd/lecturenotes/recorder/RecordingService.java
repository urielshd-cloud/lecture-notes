package com.urielshd.lecturenotes.recorder;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioManager;
import android.media.AudioRecordingConfiguration;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import com.urielshd.lecturenotes.R;
import java.io.File;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.Random;

/**
 * שירות חזית (Foreground Service) מסוג microphone שמקליט את השיעור.
 *
 * למה שירות חזית? אנדרואיד עוצר גישה למיקרופון של אפליקציות ברקע. שירות חזית עם
 * התראה קבועה מאפשר להמשיך להקליט שעה ויותר גם כשהמסך כבוי או כשעוברים לאפליקציה אחרת.
 *
 * ההקלטה: MediaRecorder → AAC מונו בתוך MPEG-4 (m4a), בקצב נתונים נמוך שמתאים לדיבור.
 * כל segmentSeconds שניות הקובץ הנוכחי נסגר ומתחיל קובץ חדש, כך שכל מקטע הוא קובץ
 * שלם שאפשר לנגן ולשלוח לתמלול בנפרד, ואם התהליך נהרג — המקטעים שנסגרו שמורים.
 *
 * כל המצב נמצא במופע היחיד של השירות; התוסף ניגש אליו ישירות (אותו תהליך).
 */
public class RecordingService extends Service {

    private static final String TAG = "RecordingService";

    public static final String ACTION_START = "com.urielshd.lecturenotes.recorder.START";
    public static final String ACTION_STOP = "com.urielshd.lecturenotes.recorder.STOP";

    static final String EXTRA_SESSION_ID = "sessionId";
    static final String EXTRA_SEGMENT_SECONDS = "segmentSeconds";
    static final String EXTRA_BITRATE = "bitrate";
    static final String EXTRA_SAMPLE_RATE = "sampleRate";
    static final String EXTRA_TITLE = "title";
    static final String EXTRA_TEXT = "text";

    private static final String CHANNEL_ID = "recording";
    private static final int NOTIFICATION_ID = 4711;
    private static final long WAKELOCK_TIMEOUT_MS = 12L * 60 * 60 * 1000; // 12 שעות לכל היותר

    /** אירועים שהשירות שולח לתוסף (ומשם ל-JS) */
    public interface Listener {
        void onSegment(SegmentInfo segment);

        void onError(String sessionId, String message);

        void onInterrupted(String sessionId, String reason);
    }

    /** תשובה לבקשת התחלה (נקראת על ה-main thread) */
    public interface StartCallback {
        void onStarted(String sessionId);

        void onFailed(String message);
    }

    /** תוצאת עצירה — כל המקטעים של הסשן */
    public static final class StopResult {

        public final String sessionId;
        public final List<SegmentInfo> segments;

        StopResult(String sessionId, List<SegmentInfo> segments) {
            this.sessionId = sessionId;
            this.segments = segments;
        }
    }

    /** תמונת מצב ל-getStatus */
    public static final class Status {

        public boolean recording;
        public boolean paused;
        public String sessionId;
        public long elapsedMs;
        public double level;
        public List<SegmentInfo> segments = new ArrayList<>();
    }

    // ---------- מצב סטטי משותף לתוסף ולשירות ----------

    private static volatile RecordingService instance;
    private static volatile Listener listener;
    private static StartCallback pendingStart;
    /** תוצאת הסשן האחרון שהסתיים (גם אם נעצר בגלל שגיאה או מההתראה) */
    private static volatile StopResult lastResult;

    public static void setListener(@Nullable Listener l) {
        listener = l;
    }

    @Nullable
    public static RecordingService getInstance() {
        return instance;
    }

    @Nullable
    public static StopResult getLastResult() {
        return lastResult;
    }

    public static synchronized boolean isStarting() {
        return pendingStart != null;
    }

    /** הפעלת השירות כשירות חזית והתחלת סשן חדש */
    public static synchronized void startRecording(Context ctx, Intent intent, StartCallback cb) {
        pendingStart = cb;
        intent.setClass(ctx, RecordingService.class);
        intent.setAction(ACTION_START);
        try {
            ContextCompat.startForegroundService(ctx, intent);
        } catch (Exception e) {
            pendingStart = null;
            cb.onFailed("לא ניתן להפעיל את שירות ההקלטה: " + e.getMessage());
        }
    }

    private static synchronized StartCallback takePendingStart() {
        StartCallback cb = pendingStart;
        pendingStart = null;
        return cb;
    }

    public static String newSessionId() {
        String ts = new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(new Date());
        return "rec_" + ts + "_" + Integer.toHexString(0x1000 + new Random().nextInt(0xF000));
    }

    // ---------- מצב הסשן ----------

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Runnable rotateRunnable = this::rotateSegment;
    private PowerManager.WakeLock wakeLock;

    private String sessionId;
    private File sessionDir;
    private long createdAt;
    private int segmentSeconds = 600;
    private int bitrate = 32000;
    private int sampleRate = 16000;
    private String title = "מקליט שיעור";
    private String text = "ההקלטה פעילה";

    private final List<SegmentInfo> segments = new ArrayList<>();
    private MediaRecorder recorder;
    private File currentFile;
    private int currentIndex = -1;
    /** זמן פעיל (ללא השהיות) שהצטבר במקטע הנוכחי עד ההמשך האחרון */
    private long segActiveAccumMs;
    /** elapsedRealtime של ההתחלה/ההמשך האחרון של המקטע הנוכחי */
    private long segResumedAt;
    private boolean recording;
    private boolean paused;
    private boolean silenced;
    private double lastLevel;

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        createChannel();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;

        if (ACTION_STOP.equals(action)) {
            // עצירה מכפתור "עצור" בהתראה
            if (isRecording()) {
                stopRecording();
                Listener l = listener;
                if (l != null) l.onInterrupted(sessionId, "stopped_from_notification");
            } else {
                stopSelf();
            }
            return START_NOT_STICKY;
        }

        if (ACTION_START.equals(action)) {
            // חובה לקרוא ל-startForeground מהר (תוך כמה שניות) אחרי startForegroundService
            title = nonEmpty(intent.getStringExtra(EXTRA_TITLE), title);
            text = nonEmpty(intent.getStringExtra(EXTRA_TEXT), text);
            if (!enterForeground()) {
                StartCallback cb = takePendingStart();
                if (cb != null) cb.onFailed("המערכת לא אפשרה להפעיל שירות הקלטה ברקע");
                stopSelf();
                return START_NOT_STICKY;
            }

            StartCallback cb = takePendingStart();
            if (isRecording()) {
                if (cb != null) cb.onFailed("כבר מתבצעת הקלטה");
                return START_NOT_STICKY;
            }
            try {
                beginSession(intent);
                if (cb != null) cb.onStarted(sessionId);
            } catch (Exception e) {
                Log.e(TAG, "start failed", e);
                cleanupAfterFailure();
                if (cb != null) cb.onFailed("הפעלת ההקלטה נכשלה: " + e.getMessage());
            }
            return START_NOT_STICKY;
        }

        // הופעל מחדש ע"י המערכת ללא פעולה — אין מה לעשות
        if (!isRecording()) stopSelf();
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        // אם המערכת הורסת את השירות באמצע — סוגרים את המקטע כדי שיישאר קובץ תקין
        synchronized (this) {
            if (recording) {
                try {
                    finalizeCurrentSegment(true);
                } catch (Exception e) {
                    Log.w(TAG, "finalize on destroy failed", e);
                }
                recording = false;
                writeManifest(true);
                lastResult = new StopResult(sessionId, new ArrayList<>(segments));
            }
        }
        mainHandler.removeCallbacksAndMessages(null);
        releaseWakeLock();
        if (instance == this) instance = null;
        super.onDestroy();
    }

    // ---------- API שהתוסף קורא לו ----------

    public synchronized boolean isRecording() {
        return recording;
    }

    public synchronized String getSessionId() {
        return sessionId;
    }

    public synchronized List<SegmentInfo> getFinishedSegments() {
        return new ArrayList<>(segments);
    }

    public synchronized void pauseRecording() {
        if (!recording) throw new IllegalStateException("אין הקלטה פעילה");
        if (paused) return;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) {
            throw new IllegalStateException("השהיה נתמכת רק מאנדרואיד 7 ומעלה");
        }
        recorder.pause();
        segActiveAccumMs += SystemClock.elapsedRealtime() - segResumedAt;
        paused = true;
        mainHandler.removeCallbacks(rotateRunnable);
        updateNotification();
    }

    public synchronized void resumeRecording() {
        if (!recording) throw new IllegalStateException("אין הקלטה פעילה");
        if (!paused) return;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) {
            throw new IllegalStateException("השהיה נתמכת רק מאנדרואיד 7 ומעלה");
        }
        recorder.resume();
        segResumedAt = SystemClock.elapsedRealtime();
        paused = false;
        scheduleRotation();
        updateNotification();
    }

    /** עוצר, סוגר את המקטע האחרון, מפסיק את השירות ומחזיר את כל המקטעים */
    public synchronized StopResult stopRecording() {
        if (!recording) {
            StopResult r = lastResult;
            return r != null ? r : new StopResult(sessionId, new ArrayList<>(segments));
        }
        mainHandler.removeCallbacks(rotateRunnable);
        finalizeCurrentSegment(true);
        recording = false;
        paused = false;
        writeManifest(true);
        StopResult result = new StopResult(sessionId, new ArrayList<>(segments));
        lastResult = result;
        shutdownService();
        return result;
    }

    public synchronized Status getStatus() {
        Status s = new Status();
        s.recording = recording;
        s.paused = paused;
        s.sessionId = recording ? sessionId : null;
        if (recording) {
            long total = 0;
            for (SegmentInfo seg : segments) total += seg.durationMs;
            s.elapsedMs = total + currentSegmentActiveMs();
            s.segments = new ArrayList<>(segments);
            if (!paused && recorder != null) {
                try {
                    // getMaxAmplitude מחזיר את השיא מאז הקריאה הקודמת
                    double lvl = recorder.getMaxAmplitude() / 32767.0;
                    lastLevel = Math.max(0, Math.min(1, lvl));
                } catch (Exception e) {
                    lastLevel = 0;
                }
            } else {
                lastLevel = 0;
            }
            s.level = lastLevel;
        }
        return s;
    }

    // ---------- לוגיקת ההקלטה ----------

    private void beginSession(Intent intent) throws Exception {
        String id = intent.getStringExtra(EXTRA_SESSION_ID);
        sessionId = SessionStore.isSafeId(id) ? id : newSessionId();
        segmentSeconds = Math.max(10, intent.getIntExtra(EXTRA_SEGMENT_SECONDS, 600));
        bitrate = clamp(intent.getIntExtra(EXTRA_BITRATE, 32000), 8000, 320000);
        sampleRate = clamp(intent.getIntExtra(EXTRA_SAMPLE_RATE, 16000), 8000, 48000);
        createdAt = System.currentTimeMillis();

        sessionDir = SessionStore.sessionDir(this, sessionId);
        if (!sessionDir.exists() && !sessionDir.mkdirs()) {
            throw new IllegalStateException("לא ניתן ליצור תיקייה להקלטה");
        }

        segments.clear();
        currentIndex = -1;
        paused = false;
        silenced = false;
        lastResult = null;

        acquireWakeLock();
        startNewSegment(0);
        recording = true;
        writeManifest(false);
        updateNotification();
    }

    private MediaRecorder createRecorder() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return new MediaRecorder(this);
        }
        //noinspection deprecation
        return new MediaRecorder();
    }

    /** יוצר MediaRecorder חדש לקובץ seg_XXX.aac ומתחיל להקליט */
    private void startNewSegment(int index) throws Exception {
        File file = new File(sessionDir, SegmentInfo.fileName(index));
        MediaRecorder mr = createRecorder();
        try {
            mr.setAudioSource(MediaRecorder.AudioSource.MIC);
            mr.setOutputFormat(MediaRecorder.OutputFormat.AAC_ADTS); // ADTS: כל פריים עצמאי — קובץ שנקטע באמצע (קריסה) עדיין קריא
            mr.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            mr.setAudioChannels(1);
            mr.setAudioSamplingRate(sampleRate);
            mr.setAudioEncodingBitRate(bitrate);
            mr.setOutputFile(file.getAbsolutePath());
            mr.setOnErrorListener((r, what, extra) -> onRecorderError(r, "MediaRecorder error " + what + "/" + extra));
            mr.prepare();
            mr.start();
        } catch (Exception e) {
            try {
                mr.release();
            } catch (Exception ignore) {
                // ignore
            }
            //noinspection ResultOfMethodCallIgnored
            file.delete();
            throw e;
        }

        recorder = mr;
        currentFile = file;
        currentIndex = index;
        segActiveAccumMs = 0;
        segResumedAt = SystemClock.elapsedRealtime();
        registerSilenceCallback(mr);
        scheduleRotation();
    }

    /**
     * זיהוי "השתקה" — כשאפליקציה אחרת (למשל שיחת טלפון) לוקחת את המיקרופון,
     * המערכת משתיקה אותנו (מקבלים שקט). מאנדרואיד 10 אפשר לזהות את זה ולדווח ל-JS.
     * ההקלטה ממשיכה, וחוזרת לקלוט קול כשהמיקרופון מתפנה.
     */
    private void registerSilenceCallback(MediaRecorder mr) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return;
        try {
            mr.registerAudioRecordingCallback(
                ContextCompat.getMainExecutor(this),
                new AudioManager.AudioRecordingCallback() {
                    @Override
                    public void onRecordingConfigChanged(List<AudioRecordingConfiguration> configs) {
                        onSilenceMaybeChanged(mr);
                    }
                }
            );
        } catch (Exception e) {
            Log.w(TAG, "registerAudioRecordingCallback failed", e);
        }
    }

    private void onSilenceMaybeChanged(MediaRecorder mr) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return;
        boolean nowSilenced;
        synchronized (this) {
            if (mr != recorder || !recording) return;
            AudioRecordingConfiguration conf;
            try {
                conf = mr.getActiveRecordingConfiguration();
            } catch (Exception e) {
                return;
            }
            nowSilenced = conf != null && conf.isClientSilenced();
            if (nowSilenced == silenced) return;
            silenced = nowSilenced;
            updateNotification();
        }
        if (nowSilenced) {
            Listener l = listener;
            if (l != null) l.onInterrupted(sessionId, "silenced");
        }
    }

    private void scheduleRotation() {
        mainHandler.removeCallbacks(rotateRunnable);
        long remaining = segmentSeconds * 1000L - segActiveAccumMs;
        mainHandler.postDelayed(rotateRunnable, Math.max(1000, remaining));
    }

    /** החלפת מקטע: סגירת הקובץ הנוכחי ופתיחת קובץ חדש (פער של עשרות מילישניות) */
    private synchronized void rotateSegment() {
        if (!recording || paused) return;
        finalizeCurrentSegment(false);
        try {
            startNewSegment(currentIndex + 1);
            writeManifest(false);
        } catch (Exception e) {
            Log.e(TAG, "rotate failed", e);
            fatal("פתיחת מקטע חדש נכשלה: " + e.getMessage());
        }
    }

    private long currentSegmentActiveMs() {
        if (recorder == null) return 0;
        return paused ? segActiveAccumMs : segActiveAccumMs + (SystemClock.elapsedRealtime() - segResumedAt);
    }

    /**
     * סוגר את המקטע הנוכחי: stop() כותב את ה-moov ומשלים קובץ m4a תקין.
     * מוסיף את המקטע לרשימה, מעדכן את המניפסט ושולח אירוע 'segment'.
     */
    private void finalizeCurrentSegment(boolean finalOne) {
        MediaRecorder mr = recorder;
        if (mr == null) return;
        long durationMs = currentSegmentActiveMs();
        recorder = null;
        boolean ok = true;
        try {
            mr.stop();
        } catch (RuntimeException e) {
            // stop() זורק אם לא נקלטו נתונים בכלל (מקטע קצר מאוד)
            Log.w(TAG, "stop() failed for segment " + currentIndex, e);
            ok = false;
        }
        try {
            mr.release();
        } catch (Exception ignore) {
            // ignore
        }

        File f = currentFile;
        currentFile = null;
        if (f == null) return;
        if (!ok || f.length() <= 0) {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
            return;
        }
        SegmentInfo seg = new SegmentInfo(sessionId, currentIndex, f.getAbsolutePath(), durationMs, f.length());
        segments.add(seg);
        writeManifest(finalOne);
        Listener l = listener;
        if (l != null) l.onSegment(seg);
    }

    private void onRecorderError(MediaRecorder mr, String message) {
        synchronized (this) {
            if (mr != recorder) return;
        }
        fatal(message);
    }

    /** שגיאה שאי אפשר להתאושש ממנה: שומרים מה שאפשר, מדווחים ועוצרים */
    private synchronized void fatal(String message) {
        if (!recording) return;
        mainHandler.removeCallbacks(rotateRunnable);
        long partialMs = currentSegmentActiveMs();
        MediaRecorder mr = recorder;
        recorder = null;
        if (mr != null) {
            try {
                mr.stop();
            } catch (Exception ignore) {
                // ignore
            }
            try {
                mr.release();
            } catch (Exception ignore) {
                // ignore
            }
        }
        // את הקובץ החלקי משאירים בדיסק — listSessions יחזיר אותו אם הוא לא ריק
        if (currentFile != null && currentFile.exists() && currentFile.length() > 0) {
            segments.add(new SegmentInfo(sessionId, currentIndex, currentFile.getAbsolutePath(), partialMs, currentFile.length()));
        }
        currentFile = null;
        recording = false;
        paused = false;
        writeManifest(true);
        lastResult = new StopResult(sessionId, new ArrayList<>(segments));
        Listener l = listener;
        if (l != null) {
            l.onError(sessionId, message);
            l.onInterrupted(sessionId, "error");
        }
        shutdownService();
    }

    private void cleanupAfterFailure() {
        mainHandler.removeCallbacks(rotateRunnable);
        if (recorder != null) {
            try {
                recorder.release();
            } catch (Exception ignore) {
                // ignore
            }
            recorder = null;
        }
        recording = false;
        if (sessionDir != null) {
            SessionStore.deleteSession(this, sessionId);
        }
        shutdownService();
    }

    private void shutdownService() {
        releaseWakeLock();
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    private void writeManifest(boolean finished) {
        if (sessionDir == null) return;
        SessionStore.writeManifest(
            sessionDir,
            sessionId,
            createdAt,
            finished,
            currentIndex,
            sampleRate,
            bitrate,
            segmentSeconds,
            segments
        );
    }

    // ---------- התראה ושירות חזית ----------

    private boolean enterForeground() {
        try {
            int type = 0;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            }
            ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification(), type);
            return true;
        } catch (Exception e) {
            // למשל ForegroundServiceStartNotAllowedException כשהאפליקציה ברקע (אנדרואיד 12+)
            Log.e(TAG, "startForeground failed", e);
            return false;
        }
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel(
            CHANNEL_ID,
            getString(R.string.recorder_channel_name),
            NotificationManager.IMPORTANCE_LOW
        );
        ch.setDescription(getString(R.string.recorder_channel_description));
        ch.setShowBadge(false);
        ch.setSound(null, null);
        ch.enableVibration(false);
        nm.createNotificationChannel(ch);
    }

    private Notification buildNotification() {
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;

        // לחיצה על ההתראה פותחת את האפליקציה
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent contentPi = null;
        if (launch != null) {
            launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            contentPi = PendingIntent.getActivity(this, 0, launch, piFlags);
        }

        Intent stop = new Intent(this, RecordingService.class).setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(this, 1, stop, piFlags);

        String body;
        if (paused) {
            body = getString(R.string.recorder_paused_text);
        } else if (silenced) {
            body = getString(R.string.recorder_silenced_text);
        } else {
            body = text;
        }

        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_mic)
            .setContentTitle(title)
            .setContentText(body)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(R.drawable.ic_stat_stop, getString(R.string.recorder_stop_action), stopPi);
        if (contentPi != null) b.setContentIntent(contentPi);

        // שעון רץ בהתראה שמראה את זמן ההקלטה נטו
        if (recording && !paused) {
            long total = 0;
            for (SegmentInfo seg : segments) total += seg.durationMs;
            total += currentSegmentActiveMs();
            b.setUsesChronometer(true).setShowWhen(true).setWhen(System.currentTimeMillis() - total);
        } else {
            b.setUsesChronometer(false).setShowWhen(false);
        }
        return b.build();
    }

    private void updateNotification() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        try {
            nm.notify(NOTIFICATION_ID, buildNotification());
        } catch (Exception e) {
            Log.w(TAG, "notify failed", e);
        }
    }

    // ---------- WakeLock ----------

    private void acquireWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) return;
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm == null) return;
        // מונע מהמעבד להירדם כשהמסך כבוי (המיקרופון ממשיך לעבוד גם בלי זה, אבל זה מוסיף אמינות)
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "lecturenotes:recorder");
        wakeLock.setReferenceCounted(false);
        wakeLock.acquire(WAKELOCK_TIMEOUT_MS);
    }

    private void releaseWakeLock() {
        if (wakeLock != null) {
            try {
                if (wakeLock.isHeld()) wakeLock.release();
            } catch (Exception ignore) {
                // ignore
            }
            wakeLock = null;
        }
    }

    private static int clamp(int v, int min, int max) {
        return Math.max(min, Math.min(max, v));
    }

    private static String nonEmpty(String s, String fallback) {
        return s != null && !s.trim().isEmpty() ? s : fallback;
    }
}
