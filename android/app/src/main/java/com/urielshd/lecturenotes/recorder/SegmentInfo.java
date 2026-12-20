package com.urielshd.lecturenotes.recorder;

import com.getcapacitor.JSObject;
import java.io.File;
import org.json.JSONException;
import org.json.JSONObject;

/** מקטע הקלטה שהסתיים — קובץ m4a שלם ועצמאי. תואם ל-NativeSegmentInfo ב-JS. */
public class SegmentInfo {

    public static final String MIME_TYPE = "audio/aac";

    public final String sessionId;
    public final int index;
    public final String path;
    public final long durationMs;
    public final long sizeBytes;

    public SegmentInfo(String sessionId, int index, String path, long durationMs, long sizeBytes) {
        this.sessionId = sessionId;
        this.index = index;
        this.path = path;
        this.durationMs = durationMs;
        this.sizeBytes = sizeBytes;
    }

    public static String fileName(int index) {
        return String.format(java.util.Locale.US, "seg_%03d.aac", index);
    }

    /** הצורה שנשלחת ל-JS */
    public JSObject toJS() {
        JSObject o = new JSObject();
        o.put("sessionId", sessionId);
        o.put("index", index);
        o.put("path", path);
        o.put("uri", "file://" + path);
        o.put("durationMs", durationMs);
        o.put("sizeBytes", sizeBytes);
        o.put("mimeType", MIME_TYPE);
        return o;
    }

    /** הצורה שנשמרת בקובץ session.json */
    public JSONObject toManifest() throws JSONException {
        JSONObject o = new JSONObject();
        o.put("index", index);
        o.put("file", new File(path).getName());
        o.put("durationMs", durationMs);
        o.put("sizeBytes", sizeBytes);
        return o;
    }
}
