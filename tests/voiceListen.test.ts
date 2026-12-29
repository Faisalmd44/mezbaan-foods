// Phase 7b: mic session (permission, language/offline retries, silence stop) with a fake engine.
import { resetEnv } from './support/browserEnv';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  startListenSession, speechErrorText, otherLanguage, SILENCE_STOP_MS, MAX_LISTEN_MS,
  type EngineEvents, type EngineResult, type SpeechEngine, type ListenPhase, type Timers
} from '../src/voice/listenSession';
import { getVoiceLanguage, setVoiceLanguage } from '../src/data/devicePrefs';
import { KEYS, isBusinessKey, isDevicePrefKey } from '../src/data/keys';
import { exportAppDataJSON } from '../src/data/storage';
import { parseVoiceBill, isVoiceBill } from '../src/voice/parseBill';
import { INITIAL_MENU_ITEMS } from '../src/data/initialData';
import type { MenuItem } from '../src/types';

beforeEach(() => resetEnv());

/** Manual clock: timers only fire when the test calls tick(). */
function fakeTimers() {
  let now = 0;
  let id = 0;
  const pending = new Map<number, { at: number; fn: () => void }>();
  const timers: Timers = {
    set: (fn, ms) => {
      pending.set(++id, { at: now + ms, fn });
      return id;
    },
    clear: (h) => void pending.delete(h as number)
  };
  const tick = (ms: number) => {
    now += ms;
    for (const [k, t] of [...pending].sort((a, b) => a[1].at - b[1].at)) {
      if (t.at <= now && pending.has(k)) {
        pending.delete(k);
        t.fn();
      }
    }
  };
  return { timers, tick, count: () => pending.size };
}

interface Call { language: string; preferOffline: boolean; events: EngineEvents; finish: (r: EngineResult) => void }

function fakeEngine(opts: { kind?: 'native' | 'web'; available?: boolean; permission?: 'granted' | 'denied' | 'blocked' } = {}) {
  const calls: Call[] = [];
  const log: string[] = [];
  const waiters: Array<() => void> = [];
  const engine: SpeechEngine = {
    kind: opts.kind ?? 'native',
    available: async () => opts.available ?? true,
    ensurePermission: async () => opts.permission ?? 'granted',
    listen: (o, events) =>
      new Promise<EngineResult>((resolve) => {
        calls.push({ ...o, events, finish: resolve });
        waiters.splice(0).forEach((w) => w());
      }),
    stop: () => void log.push('stop'),
    cancel: () => void log.push('cancel')
  };
  /** Waits until the session has called listen() n times. */
  const listening = async (n: number) => {
    const deadline = Date.now() + 1000; // a missing retry fails the test instead of hanging it
    while (calls.length < n) {
      if (Date.now() > deadline) throw new Error(`listen() was called ${calls.length} times, expected ${n}`);
      await new Promise<void>((r) => {
        waiters.push(r);
        setTimeout(r, 50);
      });
    }
    return calls[n - 1];
  };
  return { engine, calls, log, listening };
}

function recorder() {
  const phases: Array<[ListenPhase, string | undefined]> = [];
  const partials: string[] = [];
  const levels: number[] = [];
  return {
    phases,
    partials,
    levels,
    cb: {
      onPhase: (p: ListenPhase, info?: { language: string; reason?: string }) => void phases.push([p, info?.reason]),
      onPartial: (t: string) => void partials.push(t),
      onLevel: (l: number) => void levels.push(l)
    }
  };
}

test('happy path: listens in Hindi first, passes live words and returns every guess', async () => {
  const { engine, listening } = fakeEngine();
  const rec = recorder();
  const t = fakeTimers();
  const s = startListenSession(engine, 'hi-IN', rec.cb, t.timers);
  const call = await listening(1);
  assert.equal(call.language, 'hi-IN');
  assert.equal(call.preferOffline, false);
  call.events.onState('listening');
  call.events.onState('speech');
  call.events.onPartial('do zinger');
  call.events.onPartial('do zinger'); // repeats are dropped
  call.events.onPartial('do zinger burger');
  call.events.onLevel(1.7);
  call.finish({ ok: true, alternatives: ['do zinger burger', ' 2 zinger burger ', ''] });
  const out = await s.result;
  assert.deepEqual(out, { ok: true, alternatives: ['do zinger burger', '2 zinger burger'], language: 'hi-IN', offline: false });
  assert.deepEqual(rec.partials, ['do zinger', 'do zinger burger']);
  assert.deepEqual(rec.levels, [1], 'level is kept between 0 and 1');
  assert.deepEqual(rec.phases.map((p) => p[0]), ['checking', 'asking-permission', 'starting', 'listening', 'hearing', 'done']);
  assert.equal(t.count(), 0, 'no timers left running');
});

test('no voice service, or mic refused / blocked: never starts listening', async () => {
  for (const [opts, error] of [
    [{ available: false }, 'not-available'],
    [{ permission: 'denied' as const }, 'permission'],
    [{ permission: 'blocked' as const }, 'permission-blocked']
  ] as const) {
    const { engine, calls } = fakeEngine(opts);
    const out = await startListenSession(engine, 'hi-IN', recorder().cb, fakeTimers().timers).result;
    assert.deepEqual(out, { ok: false, error });
    assert.equal(calls.length, 0);
    assert.ok(speechErrorText(error).length > 0);
  }
  assert.match(speechErrorText('permission-blocked'), /Settings/);
});

test('phone has no Hindi voice: tries English once, then gives up', async () => {
  const { engine, listening } = fakeEngine();
  const rec = recorder();
  const s = startListenSession(engine, 'hi-IN', rec.cb, fakeTimers().timers);
  (await listening(1)).finish({ ok: false, error: 'language' });
  const second = await listening(2);
  assert.equal(second.language, 'en-IN');
  second.finish({ ok: false, error: 'language' });
  assert.deepEqual(await s.result, { ok: false, error: 'language' });
  assert.ok(rec.phases.some(([p, r]) => p === 'retrying' && r === 'language'));
  assert.equal(otherLanguage('en-IN'), 'hi-IN');
});

test('no internet on the phone app: retries once with the offline pack', async () => {
  const { engine, listening } = fakeEngine();
  const s = startListenSession(engine, 'hi-IN', recorder().cb, fakeTimers().timers);
  (await listening(1)).finish({ ok: false, error: 'network' });
  const second = await listening(2);
  assert.equal(second.preferOffline, true);
  assert.equal(second.language, 'hi-IN');
  second.finish({ ok: true, alternatives: ['ek coke'] });
  assert.deepEqual(await s.result, { ok: true, alternatives: ['ek coke'], language: 'hi-IN', offline: true });

  // The browser has no offline mode: no retry there.
  const web = fakeEngine({ kind: 'web' });
  const w = startListenSession(web.engine, 'hi-IN', recorder().cb, fakeTimers().timers);
  (await web.listening(1)).finish({ ok: false, error: 'network' });
  assert.deepEqual(await w.result, { ok: false, error: 'network' });
  assert.equal(web.calls.length, 1);
});

test('silence after the last words stops the mic; a hard limit stops endless noise', async () => {
  const { engine, listening, log } = fakeEngine();
  const t = fakeTimers();
  const s = startListenSession(engine, 'hi-IN', recorder().cb, t.timers);
  const call = await listening(1);
  t.tick(SILENCE_STOP_MS * 2);
  assert.deepEqual(log, [], 'no silence stop before anything was said');
  call.events.onPartial('teen');
  t.tick(SILENCE_STOP_MS - 1);
  call.events.onPartial('teen coke');
  t.tick(SILENCE_STOP_MS - 1);
  assert.deepEqual(log, [], 'new words reset the silence timer');
  t.tick(1);
  assert.deepEqual(log, ['stop']);
  call.finish({ ok: true, alternatives: ['teen coke'] });
  assert.equal((await s.result).ok, true);

  const e2 = fakeEngine();
  const t2 = fakeTimers();
  const s2 = startListenSession(e2.engine, 'hi-IN', recorder().cb, t2.timers);
  const c2 = await e2.listening(1);
  t2.tick(MAX_LISTEN_MS);
  assert.deepEqual(e2.log, ['stop']);
  c2.finish({ ok: false, error: 'no-match' });
  assert.deepEqual(await s2.result, { ok: false, error: 'no-match' });
});

test('Cancel throws the words away; Done keeps them and blocks retries', async () => {
  const { engine, listening, log } = fakeEngine();
  const s = startListenSession(engine, 'hi-IN', recorder().cb, fakeTimers().timers);
  const call = await listening(1);
  s.cancel();
  s.cancel();
  assert.deepEqual(log, ['cancel']);
  call.finish({ ok: true, alternatives: ['ek coke'] });
  assert.deepEqual(await s.result, { ok: false, error: 'cancelled' });
  assert.equal(speechErrorText('cancelled'), '', 'a plain cancel shows no error');

  const d = fakeEngine();
  const s2 = startListenSession(d.engine, 'hi-IN', recorder().cb, fakeTimers().timers);
  const c2 = await d.listening(1);
  s2.stop();
  assert.deepEqual(d.log, ['stop']);
  c2.finish({ ok: false, error: 'network' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(d.calls.length, 1, 'no hidden retry after Done');
  assert.deepEqual(await s2.result, { ok: false, error: 'network' });
});

test('voice language is a phone setting: Hindi by default, not in backups or SQLite', () => {
  assert.equal(getVoiceLanguage(), 'hi-IN');
  setVoiceLanguage('en-IN');
  assert.equal(getVoiceLanguage(), 'en-IN');
  assert.ok(!exportAppDataJSON().includes('en-IN'), 'not in the backup file');
  setVoiceLanguage('xx' as never);
  assert.equal(getVoiceLanguage(), 'hi-IN', 'unknown values fall back to Hindi');
  assert.ok(isDevicePrefKey(KEYS.VOICE_LANGUAGE));
  assert.ok(!isBusinessKey(KEYS.VOICE_LANGUAGE));
});

test('spoken dish names without a number are a bill; spoken questions are not', () => {
  const menu = INITIAL_MENU_ITEMS as MenuItem[];
  const d = (t: string) => parseVoiceBill([t], menu)!;
  assert.equal(isVoiceBill(d('zinger burger aur coke')), true);
  assert.equal(isVoiceBill(d('2 zinger burger')), true);
  assert.equal(isVoiceBill(d('zinger burger ka profit kitna hai')), false);
  assert.equal(isVoiceBill(d('ज़िंगर बर्गर कितने बिके')), false);
  assert.equal(isVoiceBill(d('is month kitna profit hua')), false);
});
