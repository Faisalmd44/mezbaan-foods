// Phase 7b: the two speech engines behind the AI window's mic button.
//  - native: our own Capacitor plugin around Android SpeechRecognizer
//    (android/app/src/main/java/com/mezbaan/pos/SpeechPlugin.java).
//  - web: the browser's Web Speech API, when the app runs in Chrome on a PC.
// Session logic (retries, timers, messages) is in listenSession.ts.

import { Capacitor, registerPlugin } from '@capacitor/core';
import type { EngineEvents, EngineResult, EngineState, SpeechEngine, SpeechErrorCode } from './listenSession';

type PermState = 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale';

interface ListenerHandle {
  remove(): Promise<void> | void;
}

interface NativeSpeechPlugin {
  isAvailable(): Promise<{ available: boolean }>;
  checkPermissions(): Promise<{ microphone: PermState }>;
  requestPermissions(opts?: { permissions: string[] }): Promise<{ microphone: PermState }>;
  listen(opts: { language: string; maxResults: number; preferOffline: boolean }): Promise<
    { ok: true; alternatives: string[]; confidences?: number[] } | { ok: false; error: string; message?: string }
  >;
  stop(): Promise<void>;
  cancel(): Promise<void>;
  openAppSettings(): Promise<void>;
  addListener(event: 'state', fn: (e: { state: EngineState }) => void): Promise<ListenerHandle>;
  addListener(event: 'partial', fn: (e: { text: string }) => void): Promise<ListenerHandle>;
  addListener(event: 'level', fn: (e: { rms: number }) => void): Promise<ListenerHandle>;
}

const NativeSpeech = registerPlugin<NativeSpeechPlugin>('MezbaanSpeech');

const KNOWN: readonly SpeechErrorCode[] = [
  'no-match', 'no-speech', 'audio', 'permission', 'permission-blocked', 'network', 'server', 'busy', 'language', 'client', 'not-available', 'cancelled'
];

function asCode(e: string | undefined): SpeechErrorCode {
  return (KNOWN as readonly string[]).includes(e || '') ? (e as SpeechErrorCode) : 'client';
}

/** Android reports loudness in dB, roughly -2 (quiet) to 10 (loud). */
export function rmsToLevel(rms: number): number {
  if (!Number.isFinite(rms)) return 0;
  return Math.max(0, Math.min(1, (rms + 2) / 12));
}

const nativeEngine: SpeechEngine = {
  kind: 'native',
  async available() {
    try {
      return (await NativeSpeech.isAvailable()).available === true;
    } catch {
      return false; // older APK without the plugin
    }
  },
  async ensurePermission() {
    try {
      const now = (await NativeSpeech.checkPermissions()).microphone;
      if (now === 'granted') return 'granted';
      // Capacitor says "denied" before asking only after "Don't ask again".
      if (now === 'denied') return 'blocked';
      const after = (await NativeSpeech.requestPermissions({ permissions: ['microphone'] })).microphone;
      return after === 'granted' ? 'granted' : 'denied';
    } catch {
      return 'denied';
    }
  },
  async listen(opts, events: EngineEvents): Promise<EngineResult> {
    const handles: ListenerHandle[] = [];
    try {
      handles.push(await NativeSpeech.addListener('state', (e: { state: EngineState }) => events.onState(e.state)));
      handles.push(await NativeSpeech.addListener('partial', (e: { text: string }) => events.onPartial(String(e.text || ''))));
      handles.push(await NativeSpeech.addListener('level', (e: { rms: number }) => events.onLevel(rmsToLevel(Number(e.rms)))));
      const r = await NativeSpeech.listen({ language: opts.language, maxResults: 5, preferOffline: opts.preferOffline });
      if (r.ok) return { ok: true, alternatives: Array.isArray(r.alternatives) ? r.alternatives.map(String) : [] };
      return { ok: false, error: asCode(r.error) };
    } catch {
      return { ok: false, error: 'client' };
    } finally {
      for (const h of handles) {
        try {
          await h.remove();
        } catch {
          /* already gone */
        }
      }
    }
  },
  stop() {
    NativeSpeech.stop().catch(() => undefined);
  },
  cancel() {
    NativeSpeech.cancel().catch(() => undefined);
  },
  openSettings() {
    NativeSpeech.openAppSettings().catch(() => undefined);
  }
};

// ---------- browser (Web Speech API) ----------

interface WebRecognitionAlt { transcript: string }
interface WebRecognitionResult { isFinal: boolean; length: number; [i: number]: WebRecognitionAlt }
interface WebRecognitionEvent { resultIndex: number; results: { length: number; [i: number]: WebRecognitionResult } }
interface WebRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onstart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onspeechend: (() => void) | null;
  onresult: ((e: WebRecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function webRecognitionCtor(): (new () => WebRecognition) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => WebRecognition; webkitSpeechRecognition?: new () => WebRecognition };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

const WEB_ERRORS: Record<string, SpeechErrorCode> = {
  'no-speech': 'no-speech',
  'audio-capture': 'audio',
  'not-allowed': 'permission',
  'service-not-allowed': 'permission',
  network: 'network',
  'language-not-supported': 'language',
  aborted: 'cancelled'
};

let webCurrent: WebRecognition | null = null;
let webCancelled = false;

const webEngine: SpeechEngine = {
  kind: 'web',
  async available() {
    return webRecognitionCtor() !== null;
  },
  async ensurePermission() {
    return 'granted'; // the browser asks by itself on start()
  },
  listen(opts, events) {
    const Ctor = webRecognitionCtor();
    if (!Ctor) return Promise.resolve({ ok: false, error: 'not-available' } as EngineResult);
    return new Promise<EngineResult>((resolve) => {
      const rec = new Ctor();
      webCurrent = rec;
      webCancelled = false;
      let finalAlts: string[] = [];
      let lastInterim = '';
      let error: SpeechErrorCode | null = null;
      rec.lang = opts.language;
      rec.interimResults = true;
      rec.maxAlternatives = 5;
      rec.continuous = false;
      rec.onstart = () => events.onState('listening');
      rec.onspeechstart = () => {
        events.onState('speech');
        events.onLevel(0.6);
      };
      rec.onspeechend = () => {
        events.onState('processing');
        events.onLevel(0);
      };
      rec.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i];
          if (res.isFinal) {
            finalAlts = [];
            for (let j = 0; j < res.length; j++) finalAlts.push(res[j].transcript);
          } else {
            lastInterim = res[0]?.transcript || lastInterim;
            events.onPartial(lastInterim);
          }
        }
      };
      rec.onerror = (e) => {
        error = WEB_ERRORS[e.error] || 'client';
      };
      rec.onend = () => {
        webCurrent = null;
        events.onState('idle');
        if (webCancelled) resolve({ ok: false, error: 'cancelled' });
        else if (finalAlts.length) resolve({ ok: true, alternatives: finalAlts });
        else if (lastInterim && (!error || error === 'cancelled')) resolve({ ok: true, alternatives: [lastInterim] });
        else resolve({ ok: false, error: error || 'no-match' });
      };
      events.onState('starting');
      try {
        rec.start();
      } catch {
        webCurrent = null;
        resolve({ ok: false, error: 'busy' });
      }
    });
  },
  stop() {
    webCurrent?.stop();
  },
  cancel() {
    webCancelled = true;
    webCurrent?.abort();
  }
};

/** The engine for this device: Android plugin in the app, Web Speech in a browser, or none. */
export function pickSpeechEngine(): SpeechEngine | null {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') return nativeEngine;
  return webRecognitionCtor() ? webEngine : null;
}
