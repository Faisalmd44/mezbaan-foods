package com.mezbaan.pos;

import android.Manifest;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

import java.util.ArrayList;

/**
 * Phase 7b: voice billing. A thin wrapper around Android's SpeechRecognizer.
 *
 * listen() resolves once per session with { alternatives, confidences } or an error
 * code (no-match, network, language, permission, ...). While listening it sends
 * "state", "partial" and "level" events. Retrying with another language or
 * offline mode is decided on the JS side (src/voice/listenSession.ts).
 *
 * checkPermissions() / requestPermissions() come from the Capacitor base class
 * and report { microphone: "granted" | "denied" | "prompt" | ... }.
 */
@CapacitorPlugin(
    name = "MezbaanSpeech",
    permissions = {
        @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO })
    }
)
public class SpeechPlugin extends Plugin {

    private static final String TAG = "MezbaanSpeech";
    /** Sound level events are sent at most this often. */
    private static final long LEVEL_EVERY_MS = 90;

    private final Handler main = new Handler(Looper.getMainLooper());
    private SpeechRecognizer recognizer;
    private PluginCall pending;
    private long lastLevelAt = 0;

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject r = new JSObject();
        r.put("available", SpeechRecognizer.isRecognitionAvailable(getContext()));
        call.resolve(r);
    }

    @PluginMethod
    public void listen(PluginCall call) {
        if (getPermissionState("microphone") != com.getcapacitor.PermissionState.GRANTED) {
            call.resolve(errorResult("permission", "Microphone permission is not given"));
            return;
        }
        final String language = call.getString("language", "hi-IN");
        final int maxResults = Math.max(1, Math.min(5, call.getInt("maxResults", 5)));
        final boolean preferOffline = Boolean.TRUE.equals(call.getBoolean("preferOffline", false));

        main.post(() -> {
            if (pending != null) {
                call.resolve(errorResult("busy", "Already listening"));
                return;
            }
            if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
                call.resolve(errorResult("not-available", "No speech recognition service on this phone"));
                return;
            }
            try {
                destroyRecognizer();
                recognizer = SpeechRecognizer.createSpeechRecognizer(getContext());
                recognizer.setRecognitionListener(new Listener());

                Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, language);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, language);
                intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, maxResults);
                intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                intent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getContext().getPackageName());
                // Many recognizers ignore these; they help where supported (long orders with pauses).
                intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2000L);
                intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 2000L);
                if (preferOffline) intent.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);

                pending = call;
                sendState("starting");
                recognizer.startListening(intent);
            } catch (Exception e) {
                Log.e(TAG, "startListening failed", e);
                PluginCall c = pending != null ? pending : call;
                pending = null;
                destroyRecognizer();
                c.resolve(errorResult("client", String.valueOf(e.getMessage())));
            }
        });
    }

    /** Stop listening and return what was heard so far. */
    @PluginMethod
    public void stop(PluginCall call) {
        main.post(() -> {
            if (recognizer != null) {
                try { recognizer.stopListening(); } catch (Exception ignored) { }
            }
            call.resolve();
        });
    }

    /** Stop listening and throw away what was heard. */
    @PluginMethod
    public void cancel(PluginCall call) {
        main.post(() -> {
            cancelSession();
            call.resolve();
        });
    }

    /** Opens this app's page in Android settings (to allow the microphone after "Don't ask again"). */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open settings", e);
        }
    }

    @Override
    protected void handleOnPause() {
        // The mic must not keep listening when the app goes to the background.
        main.post(this::cancelSession);
        super.handleOnPause();
    }

    @Override
    protected void handleOnDestroy() {
        main.post(this::cancelSession);
        super.handleOnDestroy();
    }

    // ---------- helpers ----------

    private void cancelSession() {
        if (recognizer != null) {
            try { recognizer.cancel(); } catch (Exception ignored) { }
        }
        finish(errorResult("cancelled", "Stopped"));
    }

    private void finish(JSObject result) {
        PluginCall c = pending;
        pending = null;
        destroyRecognizer();
        if (c != null) {
            sendState("idle");
            c.resolve(result);
        }
    }

    private void destroyRecognizer() {
        if (recognizer != null) {
            try { recognizer.destroy(); } catch (Exception ignored) { }
            recognizer = null;
        }
    }

    private void sendState(String state) {
        JSObject s = new JSObject();
        s.put("state", state);
        notifyListeners("state", s);
    }

    private static JSObject errorResult(String code, String message) {
        JSObject r = new JSObject();
        r.put("ok", false);
        r.put("error", code);
        r.put("message", message);
        return r;
    }

    static String errorCode(int error) {
        switch (error) {
            case SpeechRecognizer.ERROR_NO_MATCH: return "no-match";
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT: return "no-speech";
            case SpeechRecognizer.ERROR_AUDIO: return "audio";
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS: return "permission";
            case SpeechRecognizer.ERROR_NETWORK:
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
            case 11 /* ERROR_SERVER_DISCONNECTED, API 31 */:
                return "network";
            case SpeechRecognizer.ERROR_SERVER: return "server";
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY: return "busy";
            case 10 /* ERROR_TOO_MANY_REQUESTS, API 31 */: return "busy";
            case 12 /* ERROR_LANGUAGE_NOT_SUPPORTED, API 31 */:
            case 13 /* ERROR_LANGUAGE_UNAVAILABLE, API 31 */:
                return "language";
            case SpeechRecognizer.ERROR_CLIENT:
            default:
                return "client";
        }
    }

    private class Listener implements RecognitionListener {
        @Override public void onReadyForSpeech(Bundle params) { sendState("listening"); }
        @Override public void onBeginningOfSpeech() { sendState("speech"); }
        @Override public void onEndOfSpeech() { sendState("processing"); }
        @Override public void onBufferReceived(byte[] buffer) { }
        @Override public void onEvent(int eventType, Bundle params) { }

        @Override
        public void onRmsChanged(float rmsdB) {
            long now = SystemClock.uptimeMillis();
            if (now - lastLevelAt < LEVEL_EVERY_MS) return;
            lastLevelAt = now;
            JSObject l = new JSObject();
            l.put("rms", rmsdB);
            notifyListeners("level", l);
        }

        @Override
        public void onPartialResults(Bundle partial) {
            ArrayList<String> texts = partial.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            if (texts == null || texts.isEmpty() || texts.get(0) == null) return;
            JSObject p = new JSObject();
            p.put("text", texts.get(0));
            notifyListeners("partial", p);
        }

        @Override
        public void onResults(Bundle results) {
            ArrayList<String> texts = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            float[] scores = results.getFloatArray(SpeechRecognizer.CONFIDENCE_SCORES);
            JSArray alternatives = new JSArray();
            JSArray confidences = new JSArray();
            if (texts != null) {
                for (int i = 0; i < texts.size(); i++) {
                    String t = texts.get(i);
                    if (t == null || t.trim().isEmpty()) continue;
                    alternatives.put(t);
                    try {
                        confidences.put(scores != null && i < scores.length ? (double) scores[i] : -1.0);
                    } catch (Exception ignored) {
                        confidences.put(-1);
                    }
                }
            }
            if (alternatives.length() == 0) {
                finish(errorResult("no-match", "Nothing was understood"));
                return;
            }
            JSObject r = new JSObject();
            r.put("ok", true);
            r.put("alternatives", alternatives);
            r.put("confidences", confidences);
            finish(r);
        }

        @Override
        public void onError(int error) {
            // ERROR_CLIENT often follows a stop/cancel; ignore it when nothing is waiting.
            if (pending == null) return;
            finish(errorResult(errorCode(error), "Speech error " + error));
        }
    }
}
