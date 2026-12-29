// PIN credentials and lockout, stored apart from the staff list so they are
// never included in backups or the Google Sheet. Copied to SQLite like other data.
import { readJson, writeJson } from '../data/persistence';
import { KEYS } from '../data/keys';
import { getStaffList, saveStaffList } from '../data/storage';
import type { Staff } from '../types';
import { hashPin, isValidPinFormat, verifyPin } from './pinHash';
import { appendAudit } from '../audit/audit';

export const MAX_PIN_ATTEMPTS = 5;
export const LOCK_MS = 5 * 60_000;
/** PINs that must be changed on first use. */
export const DEFAULT_PINS: readonly string[] = ['0000', '1234'];

export interface Credential {
  hash: string;
  mustChange: boolean;
  failedAttempts: number;
  lockedUntil: number;
  updatedAt: number;
}

type CredentialMap = Record<string, Credential>;

function load(): CredentialMap {
  const m = readJson<unknown>(KEYS.STAFF_CREDENTIALS, {});
  return m && typeof m === 'object' && !Array.isArray(m) ? (m as CredentialMap) : {};
}

function save(m: CredentialMap): void {
  writeJson(KEYS.STAFF_CREDENTIALS, m);
}

export function getCredential(staffId: number): Credential | undefined {
  return load()[String(staffId)];
}

export function hasPin(staffId: number): boolean {
  return Boolean(getCredential(staffId));
}

export function removeCredential(staffId: number): void {
  const m = load();
  if (m[String(staffId)]) {
    delete m[String(staffId)];
    save(m);
  }
}

/** True when no active Admin has a PIN yet (fresh install or after a restore). */
export function needsAdminSetup(staffList: Staff[]): boolean {
  return !staffList.some((s) => s.role === 'ADMIN' && s.isActive !== false && hasPin(s.id));
}

export type PinCheck =
  | { ok: true; mustChange: boolean }
  | { ok: false; reason: 'inactive' | 'no-pin' | 'locked' | 'wrong-pin'; lockedUntil?: number; attemptsLeft?: number };

export async function checkStaffPin(staff: Staff, pin: string, now = Date.now()): Promise<PinCheck> {
  if (staff.isActive === false) return { ok: false, reason: 'inactive' };
  const m = load();
  const cred = m[String(staff.id)];
  if (!cred) return { ok: false, reason: 'no-pin' };
  if (cred.lockedUntil > now) return { ok: false, reason: 'locked', lockedUntil: cred.lockedUntil };

  const ok = await verifyPin(pin, cred.hash);
  const fresh = load(); // re-read: another write may have happened while hashing
  const c = fresh[String(staff.id)] ?? cred;
  if (ok) {
    if (c.failedAttempts || c.lockedUntil) {
      fresh[String(staff.id)] = { ...c, failedAttempts: 0, lockedUntil: 0 };
      save(fresh);
    }
    return { ok: true, mustChange: c.mustChange };
  }
  const failed = (c.failedAttempts || 0) + 1;
  if (failed >= MAX_PIN_ATTEMPTS) {
    const lockedUntil = now + LOCK_MS;
    fresh[String(staff.id)] = { ...c, failedAttempts: 0, lockedUntil };
    save(fresh);
    appendAudit('auth.locked', { target: staff.name, details: { staffId: staff.id, minutes: LOCK_MS / 60_000 } });
    return { ok: false, reason: 'locked', lockedUntil };
  }
  fresh[String(staff.id)] = { ...c, failedAttempts: failed };
  save(fresh);
  appendAudit('auth.login.failed', { target: staff.name, details: { staffId: staff.id, attempt: failed } });
  return { ok: false, reason: 'wrong-pin', attemptsLeft: MAX_PIN_ATTEMPTS - failed };
}

export type PinRuleError = 'format' | 'default' | 'mismatch';

/** Rules for a PIN a person chooses for themselves. */
export function checkNewPin(pin: string, confirm: string): PinRuleError | null {
  if (!isValidPinFormat(pin)) return 'format';
  if (DEFAULT_PINS.includes(pin)) return 'default';
  if (pin !== confirm) return 'mismatch';
  return null;
}

/**
 * Stores a PIN. `mustChange` = the person must choose their own on next use
 * (set by an Admin, or a default PIN).
 */
export async function setStaffPin(staffId: number, pin: string, mustChange: boolean): Promise<void> {
  if (!isValidPinFormat(pin)) throw new Error('PIN must be 4 to 6 digits');
  const hash = await hashPin(pin);
  const m = load();
  m[String(staffId)] = { hash, mustChange, failedAttempts: 0, lockedUntil: 0, updatedAt: Date.now() };
  save(m);
}

/**
 * One-time conversion of plain-text PINs (pre-Phase 3) to salted hashes.
 * Every staff record loses its `pin` field. A staff member who already has a
 * credential keeps it. Default or badly formatted PINs must be changed on first use.
 * Also used after a restore of an old backup that still contains PINs.
 */
export async function migratePlainPins(): Promise<{ converted: number; stripped: number }> {
  const staff = getStaffList();
  const withPin = staff.filter((s) => typeof s.pin === 'string');
  if (withPin.length === 0) return { converted: 0, stripped: 0 };

  const m = load();
  let converted = 0;
  for (const s of withPin) {
    const pin = String(s.pin);
    if (m[String(s.id)] || pin === '') continue;
    m[String(s.id)] = {
      hash: await hashPin(pin),
      mustChange: DEFAULT_PINS.includes(pin) || !isValidPinFormat(pin),
      failedAttempts: 0,
      lockedUntil: 0,
      updatedAt: Date.now()
    };
    converted++;
  }
  // Save hashes first, then remove plain PINs (a crash in between keeps both, never neither).
  if (converted) save(m);
  const latest = getStaffList().map((s) => {
    if (!('pin' in s)) return s;
    const { pin: _drop, ...rest } = s;
    return rest as Staff;
  });
  saveStaffList(latest);
  appendAudit('auth.pins.converted', { actor: null, details: { converted, stripped: withPin.length } });
  return { converted, stripped: withPin.length };
}
