// Phase 7b: one "tap the mic, speak, get text" session.
//
// The speech engine (Android SpeechRecognizer or the browser's Web Speech API,
// see speechEngine.ts) is passed in, so this logic runs in tests without a phone.
// It handles: the mic permission, retrying in the other language when the phone
// has no voice for the chosen one, retrying offline when there is no internet,
// a silence auto-stop and a hard time limit.

import type { VoiceLanguage } from '../data/devicePrefs';

export type SpeechErrorCode =
  | 'no-match'
  | 'no-speech'
  | 'audio'
  | 'permission'
  | 'permission-blocked'
  | 'network'
  | 'server'
  | 'busy'
  | 'language'
  | 'client'
  | 'not-available'
  | 'cancelled';

export type EngineResult = { ok: true; alternatives: string[] } | { ok: false; error: SpeechErrorCode };

export type EngineState = 'starting' | 'listening' | 'speech' | 'processing' | 'idle';

export interface EngineEvents {
  onState(state: EngineState): void;
  onPartial(text: string): void;
  /** Sound level, 0 (quiet) to 1 (loud). */
  onLevel(level: number): void;
}

export interface SpeechEngine {
  kind: 'native' | 'web';
  available(): Promise<boolean>;
  /** Asks for the mic if needed. 'blocked' = the user chose "Don't ask again". */
  ensurePermission(): Promise<'granted' | 'denied' | 'blocked'>;
  listen(opts: { language: VoiceLanguage; preferOffline: boolean }, events: EngineEvents): Promise<EngineResult>;
  /** Stop and keep what was heard. */
  stop(): void;
  /** Stop and throw away what was heard. */
  cancel(): void;
  openSettings?(): void;
}

export type ListenPhase =
  | 'checking'
  | 'asking-permission'
  | 'starting'
  | 'listening'
  | 'hearing'
  | 'processing'
  | 'retrying'
  | 'done';

export type SessionOutcome =
  | { ok: true; alternatives: string[]; language: VoiceLanguage; offline: boolean }
  | { ok: false; error: SpeechErrorCode };

export interface SessionCallbacks {
  onPhase(phase: ListenPhase, info?: { language: VoiceLanguage; reason?: 'language' | 'network' }): void;
  onPartial(text: string): void;
  onLevel(level: number): void;
}

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>)
};

/** After the last new words, stop if nothing more is heard for this long. */
export const SILENCE_STOP_MS = 3000;
/** Never listen longer than this in one go. */
export const MAX_LISTEN_MS = 20000;

export interface ListenSession {
  result: Promise<SessionOutcome>;
  /** "Done": stop now and use what was heard. */
  stop(): void;
  /** "Cancel": stop now and throw it away. */
  cancel(): void;
}

export function otherLanguage(lang: VoiceLanguage): VoiceLanguage {
  return lang === 'hi-IN' ? 'en-IN' : 'hi-IN';
}

export function startListenSession(
  engine: SpeechEngine,
  language: VoiceLanguage,
  cb: SessionCallbacks,
  timers: Timers = realTimers
): ListenSession {
  let cancelled = false;
  let stopped = false;
  let listening = false;
  let silenceTimer: unknown = null;
  let maxTimer: unknown = null;

  const clearTimers = () => {
    if (silenceTimer !== null) timers.clear(silenceTimer);
    if (maxTimer !== null) timers.clear(maxTimer);
    silenceTimer = maxTimer = null;
  };

  const armSilence = () => {
    if (silenceTimer !== null) timers.clear(silenceTimer);
    silenceTimer = timers.set(() => {
      silenceTimer = null;
      if (listening) engine.stop();
    }, SILENCE_STOP_MS);
  };

  const attempt = async (lang: VoiceLanguage, preferOffline: boolean): Promise<EngineResult> => {
    listening = true;
    let lastPartial = '';
    maxTimer = timers.set(() => {
      maxTimer = null;
      if (listening) engine.stop();
    }, MAX_LISTEN_MS);
    try {
      return await engine.listen(
        { language: lang, preferOffline },
        {
          onState: (s) => {
            if (cancelled) return;
            if (s === 'listening') cb.onPhase('listening', { language: lang });
            else if (s === 'speech') cb.onPhase('hearing', { language: lang });
            else if (s === 'processing') cb.onPhase('processing', { language: lang });
          },
          onPartial: (text) => {
            if (cancelled) return;
            const t = text.trim();
            if (!t || t === lastPartial) return;
            lastPartial = t;
            cb.onPartial(t);
            armSilence();
          },
          onLevel: (level) => {
            if (!cancelled) cb.onLevel(Math.max(0, Math.min(1, level)));
          }
        }
      );
    } finally {
      listening = false;
      clearTimers();
    }
  };

  const run = async (): Promise<SessionOutcome> => {
    cb.onPhase('checking');
    if (!(await engine.available())) return { ok: false, error: 'not-available' };
    if (cancelled) return { ok: false, error: 'cancelled' };

    cb.onPhase('asking-permission');
    const perm = await engine.ensurePermission();
    if (perm === 'denied') return { ok: false, error: 'permission' };
    if (perm === 'blocked') return { ok: false, error: 'permission-blocked' };
    // Done/Cancel pressed before the mic opened: do not start it.
    if (cancelled || stopped) return { ok: false, error: 'cancelled' };

    let lang = language;
    let offline = false;
    let triedOtherLanguage = false;
    let triedOffline = false;
    cb.onPhase('starting', { language: lang });

    for (;;) {
      const r = await attempt(lang, offline);
      if (cancelled) return { ok: false, error: 'cancelled' };
      if (r.ok) {
        const alternatives = r.alternatives.map((a) => a.trim()).filter(Boolean);
        if (alternatives.length === 0) return { ok: false, error: 'no-match' };
        return { ok: true, alternatives, language: lang, offline };
      }
      // Retries happen only if the user has not pressed Done.
      if (stopped) return r;
      if (r.error === 'language' && !triedOtherLanguage) {
        triedOtherLanguage = true;
        lang = otherLanguage(lang);
        cb.onPhase('retrying', { language: lang, reason: 'language' });
        continue;
      }
      if (r.error === 'network' && !triedOffline && engine.kind === 'native') {
        triedOffline = true;
        offline = true;
        cb.onPhase('retrying', { language: lang, reason: 'network' });
        continue;
      }
      return r;
    }
  };

  const result = run().then(
    (r) => {
      cb.onPhase('done');
      return r;
    },
    (): SessionOutcome => {
      cb.onPhase('done');
      return { ok: false, error: cancelled ? 'cancelled' : 'client' };
    }
  );

  return {
    result,
    stop: () => {
      if (cancelled || stopped) return;
      stopped = true;
      if (listening) engine.stop();
    },
    cancel: () => {
      if (cancelled) return;
      cancelled = true;
      clearTimers();
      if (listening) engine.cancel();
    }
  };
}

/** What to tell the user (Hinglish, like the rest of the assistant). Empty for a plain cancel. */
export function speechErrorText(error: SpeechErrorCode): string {
  switch (error) {
    case 'cancelled':
      return '';
    case 'no-match':
    case 'no-speech':
      return '🎙️ Kuch samajh nahi aaya. Mic dabakar phone ke paas saaf bolein, jaise: "2 zinger burger aur ek coke, UPI".';
    case 'permission':
      return '🎙️ Mic ki permission nahi mili. Dobara mic dabayein aur "Allow" chunein.';
    case 'permission-blocked':
      return '🎙️ Mic permission band hai. Phone Settings → Apps → Mezbaan → Permissions → Microphone → Allow karein.';
    case 'not-available':
      return '🎙️ Is phone par voice service nahi mili. Play Store se "Google" app ya "Speech Recognition & Synthesis" update karein. Tab tak type karke bill banayein.';
    case 'network':
      return '🎙️ Internet nahi hai aur offline voice pack nahi mila. Settings → Voice billing mein offline pack ka tareeka dekhein, ya type karein.';
    case 'language':
      return '🎙️ Is phone par Hindi/English voice nahi mili. Google app mein voice language add karein, ya type karein.';
    case 'audio':
      return '🎙️ Mic chal nahi raha. Kisi call ya doosri app ne mic to nahi le rakha? Phir try karein.';
    case 'busy':
      return '🎙️ Voice service busy hai. 2 second baad dobara mic dabayein.';
    case 'server':
    case 'client':
    default:
      return '🎙️ Voice mein dikkat aayi. Dobara mic dabayein, ya type karein.';
  }
}
