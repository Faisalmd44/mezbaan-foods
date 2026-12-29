// Append-only audit log (Phase 3).
//
// Records money changes, deletions, restores, settings changes and logins,
// with who did it and when. There is no function to edit or delete entries,
// restore never overwrites the log, and it is included (read-only) in file
// backups. Stored under KEYS.AUDIT_LOG and copied to SQLite (audit_log table).
import { readJson, writeJson } from '../data/persistence';
import { KEYS } from '../data/keys';
import { getSessionActor } from '../auth/session';

export interface AuditEntry {
  /** 1, 2, 3, … — a gap means entries are missing. */
  seq: number;
  ts: number;
  actorId: number | null;
  actorName: string;
  action: string;
  /** e.g. bill number, customer name, staff id */
  target?: string;
  /** rupees, when the action moves money */
  amount?: number;
  details?: Record<string, unknown>;
}

export function loadAuditLog(): AuditEntry[] {
  const list = readJson<unknown>(KEYS.AUDIT_LOG, []);
  return Array.isArray(list) ? (list as AuditEntry[]) : [];
}

/** Adds one entry. Never throws: a logging problem must not block the action itself. */
export function appendAudit(action: string, data: { target?: string; amount?: number; details?: Record<string, unknown>; actor?: { id: number; name: string } | null } = {}): void {
  try {
    const list = loadAuditLog();
    const who = data.actor !== undefined ? data.actor : getSessionActor();
    const entry: AuditEntry = {
      seq: (list.length ? Number(list[list.length - 1].seq) || list.length : 0) + 1,
      ts: Date.now(),
      actorId: who ? who.id : null,
      actorName: who ? who.name : 'system',
      action
    };
    if (data.target !== undefined) entry.target = data.target;
    if (data.amount !== undefined) entry.amount = data.amount;
    if (data.details !== undefined) entry.details = data.details;
    list.push(entry);
    writeJson(KEYS.AUDIT_LOG, list);
  } catch (e) {
    console.error('[audit] could not record', action, e);
  }
}

const lastThrottled = new Map<string, number>();

/**
 * For edits saved on every keystroke (purchase rates, overhead): records at
 * most one entry per `throttleKey` per `windowMs`.
 */
export function appendAuditThrottled(throttleKey: string, windowMs: number, action: string, data: Parameters<typeof appendAudit>[1] = {}): void {
  const now = Date.now();
  const last = lastThrottled.get(throttleKey);
  if (last !== undefined && now - last < windowMs) return;
  lastThrottled.set(throttleKey, now);
  appendAudit(action, data);
}

/** Test helper. */
export function resetAuditThrottle(): void {
  lastThrottled.clear();
}
