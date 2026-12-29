// Fixed monthly overhead used by the profit card (moved out of SalesScreen).
import { kv, writeJson } from './persistence';
import { KEYS } from './keys';

/** YYYY-MM → amount as typed (string). Falls back to the single legacy value for the current month. */
export function loadOverheadByMonth(now: Date = new Date()): Record<string, string> {
  try {
    const raw = kv.getItem(KEYS.OVERHEAD_BY_MONTH);
    if (raw) {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    }
    const legacy = kv.getItem(KEYS.OVERHEAD_LEGACY);
    const curKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    return legacy && parseFloat(legacy) > 0 ? { [curKey]: legacy } : {};
  } catch {
    return {};
  }
}

export function saveOverheadByMonth(map: Record<string, string>): void {
  writeJson(KEYS.OVERHEAD_BY_MONTH, map);
}
