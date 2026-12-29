import { appendAudit } from '../audit/audit';
// Preferences that belong to this phone, not to the business records.
import { kv } from './persistence';
import { KEYS } from './keys';

export function getDarkMode(): boolean {
  return kv.getItem(KEYS.DARK_MODE) === 'true';
}

export function setDarkMode(enabled: boolean): void {
  kv.setItem(KEYS.DARK_MODE, String(enabled));
}

export function getGoogleSheetUrl(): string {
  return kv.getItem(KEYS.GOOGLE_SHEET_URL) || '';
}

export function setGoogleSheetUrl(url: string): void {
  const before = getGoogleSheetUrl();
  kv.setItem(KEYS.GOOGLE_SHEET_URL, url.trim());
  if (before !== url.trim()) appendAudit('settings.change', { target: 'googleSheetUrl', details: { set: Boolean(url.trim()) } });
}

export function getPrinterPref(key: 'ACTIVE_PRINTER_ID' | 'AUTO_PRINT' | 'DEFAULT_PAPER_WIDTH'): string | null {
  return kv.getItem(KEYS[key]);
}

export function setPrinterPref(key: 'ACTIVE_PRINTER_ID' | 'AUTO_PRINT' | 'DEFAULT_PAPER_WIDTH', value: string): void {
  kv.setItem(KEYS[key], value);
}

/** Phase 7b: language the mic listens in first. Hindi also catches Hinglish. */
export type VoiceLanguage = 'hi-IN' | 'en-IN';

export function getVoiceLanguage(): VoiceLanguage {
  return kv.getItem(KEYS.VOICE_LANGUAGE) === 'en-IN' ? 'en-IN' : 'hi-IN';
}

export function setVoiceLanguage(lang: VoiceLanguage): void {
  kv.setItem(KEYS.VOICE_LANGUAGE, lang === 'en-IN' ? 'en-IN' : 'hi-IN');
}
