package com.urielshd.lecturenotes.recorder;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.List;

/**
 * תוסף Capacitor בשם BackgroundRecorder — הגשר בין קוד ה-JS
 * (src/services/audio/nativePlugin.ts) לבין RecordingService.
 *
 * אירועים ל-JS: 'segment' (מקטע נסגר), 'error' (שגיאה), 'interrupted'
 * (reason: 'silenced' — אפליקציה אחרת לקחה את המיקרופון וההקלטה ממשיכה;
 *  'error' — ההקלטה נעצרה בגלל שגיאה; 'stopped_from_notification' — המשתמש לחץ "עצור" בהתראה).
 */
@CapacitorPlugin(
    name = "BackgroundRecorder",
    permissions = {
        @Permission(alias = BackgroundRecorderPlugin.MICROPHONE, strings = { Manifest.permission.RECORD_AUDIO }),
        @Permission(alias = BackgroundRecorderPlugin.NOTIFICATIONS, strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class BackgroundRecorderPlugin extends Plugin {

    static final String MICROPHONE = "microphone";
    static final String NOTIFICATIONS = "notifications";

    private final RecordingService.Listener serviceListener = new RecordingService.Listener() {
        @Override
        public void onSegment(SegmentInfo segment) {
            // retainUntilConsumed=true: אם ה-WebView עוד לא האזין, האירוע יישמר עד שיאזין
            notifyListeners("segment", segment.toJS(), true);
        }

        @Override
        public void onError(String sessionId, String message) {
            JSObject o = new JSObject();
            o.put("sessionId", sessionId);
            o.put("message", message);
            notifyListeners("error", o, true);
        }

        @Override
        public void onInterrupted(String sessionId, String reason) {
            JSObject o = new JSObject();
            o.put("sessionId", sessionId);
            o.put("reason", reason);
            notifyListeners("interrupted", o, true);
        }
    };

    @Override
    public void load() {
        RecordingService.setListener(serviceListener);
    }

    @Override
    protected void handleOnDestroy() {
        // ה-Activity נהרסה — השירות ממשיך להקליט, רק מפסיקים לשלוח אירועים ל-WebView שנסגר
        RecordingService.setListener(null);
    }

    // ---------- הרשאות ----------

    private JSObject permissionResult() {
        JSObject o = new JSObject();
        o.put(MICROPHONE, getPermissionState(MICROPHONE).toString());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            o.put(NOTIFICATIONS, getPermissionState(NOTIFICATIONS).toString());
        } else {
            // מתחת לאנדרואיד 13 אין צורך בהרשאה להתראות
            o.put(NOTIFICATIONS, PermissionState.GRANTED.toString());
        }
        return o;
    }

    @Override
    @PluginMethod
    public void checkPermissions(PluginCall call) {
        call.resolve(permissionResult());
    }

    @Override
    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            requestPermissionForAliases(new String[] { MICROPHONE, NOTIFICATIONS }, call, "permissionsCallback");
        } else {
            requestPermissionForAlias(MICROPHONE, call, "permissionsCallback");
        }
    }

    @PermissionCallback
    private void permissionsCallback(PluginCall call) {
        call.resolve(permissionResult());
    }

    // ---------- הקלטה ----------

    @PluginMethod
    public void start(final PluginCall call) {
        if (getPermissionState(MICROPHONE) != PermissionState.GRANTED) {
            call.reject("אין הרשאת מיקרופון", "PERMISSION_DENIED");
            return;
        }
        RecordingService svc = RecordingService.getInstance();
        if ((svc != null && svc.isRecording()) || RecordingService.isStarting()) {
            call.reject("כבר מתבצעת הקלטה", "ALREADY_RECORDING");
            return;
        }

        Intent intent = new Intent();
        intent.putExtra(RecordingService.EXTRA_SESSION_ID, RecordingService.newSessionId());
        intent.putExtra(RecordingService.EXTRA_SEGMENT_SECONDS, intOption(call, "segmentSeconds", 600));
        intent.putExtra(RecordingService.EXTRA_BITRATE, intOption(call, "bitrate", 32000));
        intent.putExtra(RecordingService.EXTRA_SAMPLE_RATE, intOption(call, "sampleRate", 16000));
        intent.putExtra(RecordingService.EXTRA_TITLE, call.getString("notificationTitle", "מקליט שיעור"));
        intent.putExtra(RecordingService.EXTRA_TEXT, call.getString("notificationText", "ההקלטה פעילה — אפשר לכבות את המסך"));

        RecordingService.startRecording(
            getContext(),
            intent,
            new RecordingService.StartCallback() {
                @Override
                public void onStarted(String sessionId) {
                    JSObject o = new JSObject();
                    o.put("sessionId", sessionId);
                    call.resolve(o);
                }

                @Override
                public void onFailed(String message) {
                    call.reject(message, "START_FAILED");
                }
            }
        );
    }

    @PluginMethod
    public void pause(PluginCall call) {
        RecordingService svc = RecordingService.getInstance();
        if (svc == null || !svc.isRecording()) {
            call.reject("אין הקלטה פעילה", "NOT_RECORDING");
            return;
        }
        try {
            svc.pauseRecording();
            call.resolve();
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()), "PAUSE_FAILED", e);
        }
    }

    @PluginMethod
    public void resume(PluginCall call) {
        RecordingService svc = RecordingService.getInstance();
        if (svc == null || !svc.isRecording()) {
            call.reject("אין הקלטה פעילה", "NOT_RECORDING");
            return;
        }
        try {
            svc.resumeRecording();
            call.resolve();
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()), "RESUME_FAILED", e);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        RecordingService svc = RecordingService.getInstance();
        RecordingService.StopResult result;
        if (svc != null && svc.isRecording()) {
            result = svc.stopRecording();
        } else {
            // ההקלטה כבר נעצרה (שגיאה / כפתור בהתראה) — מחזירים את תוצאת הסשן האחרון
            result = RecordingService.getLastResult();
        }
        if (result == null || result.sessionId == null) {
            call.reject("אין הקלטה פעילה", "NOT_RECORDING");
            return;
        }
        JSObject o = new JSObject();
        o.put("sessionId", result.sessionId);
        o.put("segments", segmentsToJS(result.segments));
        call.resolve(o);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        RecordingService svc = RecordingService.getInstance();
        JSObject o = new JSObject();
        if (svc == null) {
            o.put("recording", false);
            o.put("paused", false);
            o.put("elapsedMs", 0);
            o.put("level", 0);
            o.put("segments", new JSArray());
        } else {
            RecordingService.Status s = svc.getStatus();
            o.put("recording", s.recording);
            o.put("paused", s.paused);
            if (s.sessionId != null) o.put("sessionId", s.sessionId);
            o.put("elapsedMs", s.elapsedMs);
            o.put("level", s.level);
            o.put("segments", segmentsToJS(s.segments));
        }
        call.resolve(o);
    }

    @PluginMethod
    public void listSessions(PluginCall call) {
        RecordingService svc = RecordingService.getInstance();
        String activeId = null;
        List<SegmentInfo> activeSegs = null;
        if (svc != null && svc.isRecording()) {
            activeId = svc.getSessionId();
            activeSegs = svc.getFinishedSegments();
        }
        JSArray sessions = new JSArray();
        for (SessionStore.SessionEntry e : SessionStore.listSessions(getContext(), activeId, activeSegs)) {
            JSObject so = new JSObject();
            so.put("sessionId", e.sessionId);
            so.put("segments", segmentsToJS(e.segments));
            sessions.put(so);
        }
        JSObject o = new JSObject();
        o.put("sessions", sessions);
        call.resolve(o);
    }

    @PluginMethod
    public void deleteSession(PluginCall call) {
        String sessionId = call.getString("sessionId");
        if (!SessionStore.isSafeId(sessionId)) {
            call.reject("sessionId לא תקין", "INVALID_ARGUMENT");
            return;
        }
        RecordingService svc = RecordingService.getInstance();
        if (svc != null && svc.isRecording() && sessionId.equals(svc.getSessionId())) {
            call.reject("לא ניתן למחוק הקלטה שעדיין פעילה", "SESSION_ACTIVE");
            return;
        }
        if (SessionStore.deleteSession(getContext(), sessionId)) {
            call.resolve();
        } else {
            call.reject("מחיקת ההקלטה נכשלה", "DELETE_FAILED");
        }
    }

    // ---------- עזר ----------

    private static JSArray segmentsToJS(List<SegmentInfo> segs) {
        JSArray arr = new JSArray();
        if (segs != null) {
            for (SegmentInfo s : segs) arr.put(s.toJS());
        }
        return arr;
    }

    /** קריאת מספר מהאופציות — JS עלול לשלוח 600 או 600.0 */
    private static int intOption(PluginCall call, String name, int def) {
        Object v = call.getData().opt(name);
        if (v instanceof Number) {
            double d = ((Number) v).doubleValue();
            if (!Double.isNaN(d) && d > 0) return (int) Math.round(d);
        }
        return def;
    }
}
