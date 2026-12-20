package com.urielshd.lecturenotes.recorder;

import android.content.Context;
import android.media.MediaMetadataRetriever;
import android.util.Log;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * ניהול התיקיות של ההקלטות בדיסק:
 *   getFilesDir()/recordings/<sessionId>/seg_000.aac, seg_001.aac, ..., session.json
 *
 * קובץ session.json (מניפסט) מתעדכן בכל פעם שמקטע נסגר, כך שגם אחרי קריסה או
 * סגירה של התהליך אפשר לשחזר את רשימת המקטעים ואת משכי הזמן שלהם.
 */
public final class SessionStore {

    private static final String TAG = "SessionStore";
    public static final String MANIFEST = "session.json";
    private static final Pattern SAFE_ID = Pattern.compile("^[A-Za-z0-9_-]{1,80}$");
    private static final Pattern SEG_FILE = Pattern.compile("^seg_(\\d{3,})\\.aac$");

    private SessionStore() {}

    public static File root(Context ctx) {
        File dir = new File(ctx.getFilesDir(), "recordings");
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    public static boolean isSafeId(String id) {
        return id != null && SAFE_ID.matcher(id).matches();
    }

    public static File sessionDir(Context ctx, String sessionId) {
        return new File(root(ctx), sessionId);
    }

    /** כתיבה אטומית של המניפסט (קובץ זמני ואז rename) */
    public static void writeManifest(
        File dir,
        String sessionId,
        long createdAt,
        boolean finished,
        int currentIndex,
        int sampleRate,
        int bitrate,
        int segmentSeconds,
        List<SegmentInfo> segments
    ) {
        try {
            JSONObject root = new JSONObject();
            root.put("version", 1);
            root.put("sessionId", sessionId);
            root.put("createdAt", createdAt);
            root.put("finished", finished);
            root.put("currentIndex", currentIndex);
            root.put("sampleRate", sampleRate);
            root.put("bitrate", bitrate);
            root.put("segmentSeconds", segmentSeconds);
            JSONArray arr = new JSONArray();
            for (SegmentInfo s : segments) {
                arr.put(s.toManifest());
            }
            root.put("segments", arr);

            File tmp = new File(dir, MANIFEST + ".tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                out.write(root.toString().getBytes(StandardCharsets.UTF_8));
                out.getFD().sync();
            }
            File target = new File(dir, MANIFEST);
            if (!tmp.renameTo(target)) {
                Log.w(TAG, "rename of manifest failed");
            }
        } catch (JSONException | IOException e) {
            Log.e(TAG, "writeManifest failed", e);
        }
    }

    private static JSONObject readManifest(File dir) {
        File f = new File(dir, MANIFEST);
        if (!f.exists()) return null;
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[(int) f.length()];
            int off = 0;
            while (off < buf.length) {
                int r = in.read(buf, off, buf.length - off);
                if (r < 0) break;
                off += r;
            }
            return new JSONObject(new String(buf, 0, off, StandardCharsets.UTF_8));
        } catch (IOException | JSONException e) {
            Log.w(TAG, "readManifest failed for " + dir, e);
            return null;
        }
    }

    /**
     * כל הסשנים בדיסק עם המקטעים שלהם.
     * מקטע שלא מופיע במניפסט (למשל כי התהליך מת בזמן שנכתב) נכלל אם גודלו גדול מ-0;
     * משך הזמן שלו מנוסה להיקרא מהקובץ, ואם אי אפשר — 0.
     *
     * @param activeSessionId הסשן שמוקלט כרגע (אם יש) — ממנו מוחזרים רק מקטעים שנסגרו
     * @param activeSegments  המקטעים שכבר נסגרו בסשן הפעיל
     */
    public static List<SessionEntry> listSessions(Context ctx, String activeSessionId, List<SegmentInfo> activeSegments) {
        List<SessionEntry> result = new ArrayList<>();
        File[] dirs = root(ctx).listFiles(File::isDirectory);
        if (dirs == null) return result;
        Arrays.sort(dirs, (a, b) -> a.getName().compareTo(b.getName()));

        for (File dir : dirs) {
            String sessionId = dir.getName();
            if (!isSafeId(sessionId)) continue;

            if (sessionId.equals(activeSessionId)) {
                result.add(new SessionEntry(sessionId, new ArrayList<>(activeSegments)));
                continue;
            }

            Map<String, Long> knownDurations = new HashMap<>();
            JSONObject manifest = readManifest(dir);
            if (manifest != null) {
                JSONArray arr = manifest.optJSONArray("segments");
                if (arr != null) {
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject s = arr.optJSONObject(i);
                        if (s != null) knownDurations.put(s.optString("file"), s.optLong("durationMs", 0));
                    }
                }
            }

            File[] files = dir.listFiles((d, name) -> SEG_FILE.matcher(name).matches());
            List<SegmentInfo> segs = new ArrayList<>();
            if (files != null) {
                Arrays.sort(files, (a, b) -> a.getName().compareTo(b.getName()));
                for (File f : files) {
                    long size = f.length();
                    if (size <= 0) continue;
                    java.util.regex.Matcher m = SEG_FILE.matcher(f.getName());
                    if (!m.matches()) continue;
                    int index = Integer.parseInt(m.group(1));
                    Long dur = knownDurations.get(f.getName());
                    long durationMs = dur != null ? dur : probeDurationMs(f);
                    segs.add(new SegmentInfo(sessionId, index, f.getAbsolutePath(), durationMs, size));
                }
            }
            result.add(new SessionEntry(sessionId, segs));
        }
        return result;
    }

    /** ניסיון לקרוא את משך הקובץ; קובץ m4a שלא נסגר כראוי (בלי moov) יחזיר 0 */
    private static long probeDurationMs(File f) {
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            r.setDataSource(f.getAbsolutePath());
            String d = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            return d != null ? Long.parseLong(d) : 0;
        } catch (Exception e) {
            return 0;
        } finally {
            try {
                r.release();
            } catch (Exception ignore) {
                // ignore
            }
        }
    }

    public static boolean deleteSession(Context ctx, String sessionId) {
        if (!isSafeId(sessionId)) return false;
        File dir = sessionDir(ctx, sessionId);
        if (!dir.exists()) return true;
        return deleteRecursive(dir);
    }

    private static boolean deleteRecursive(File f) {
        File[] children = f.listFiles();
        if (children != null) {
            for (File c : children) deleteRecursive(c);
        }
        return f.delete();
    }

    public static final class SessionEntry {

        public final String sessionId;
        public final List<SegmentInfo> segments;

        SessionEntry(String sessionId, List<SegmentInfo> segments) {
            this.sessionId = sessionId;
            this.segments = segments;
        }
    }
}
