// Who is using the app right now (no React; used by the audit log too).
import type { Staff } from '../types';

export const PIN_GRACE_MS = 2 * 60_000;

let actor: Staff | null = null;
const lastPinAt = new Map<number, number>();

export function getSessionActor(): Staff | null {
  return actor;
}

export function setSessionActor(staff: Staff | null): void {
  actor = staff;
}

/** Records a successful PIN entry, so the same person is not asked again for PIN_GRACE_MS. */
export function markPinEntered(staffId: number, now = Date.now()): void {
  lastPinAt.set(staffId, now);
}

export function withinPinGrace(staffId: number, now = Date.now()): boolean {
  const t = lastPinAt.get(staffId);
  return t !== undefined && now - t < PIN_GRACE_MS;
}

export function resetSession(): void {
  actor = null;
  lastPinAt.clear();
}
