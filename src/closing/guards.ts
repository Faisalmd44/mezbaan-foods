// Phase 4e: locks for closed days. Screens call these before changing
// anything dated on a day; a closed day needs Admin approval (PIN).
import { authController } from '../auth/authController';
import { toDateKey } from '../finance/profit';
import { isDayClosed } from './dailyClosing';

export const todayKey = () => toDateKey(Date.now());

/** Resolves true if the change may go ahead (day open, or Admin approved). */
export async function allowChangeOn(dateKey: string | undefined | null, what: string): Promise<boolean> {
  if (!isDayClosed(dateKey)) return true;
  return authController.requirePermission('closed.day.edit', `${what} on ${dateKey}, which is closed`);
}

/** For inputs saved on every keystroke: true only if already approved; otherwise asks once. */
export function canChangeNowOn(dateKey: string | undefined | null, what: string): boolean {
  if (!isDayClosed(dateKey)) return true;
  if (authController.isApprovedNow('closed.day.edit')) return true;
  void authController.requirePermission('closed.day.edit', `${what} on ${dateKey}, which is closed`);
  return false;
}

/** Before a sale: if today is closed, an Admin must approve; returns whether to go ahead and if it is after close. */
export async function allowSaleNow(): Promise<{ ok: boolean; afterClose: boolean; dateKey: string }> {
  const dateKey = todayKey();
  if (!isDayClosed(dateKey)) return { ok: true, afterClose: false, dateKey };
  const ok = await authController.requirePermission('closed.day.edit', `a sale after today was closed`);
  return { ok, afterClose: ok, dateKey };
}
