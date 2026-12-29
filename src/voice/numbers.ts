/**
 * Quantity words in Hindi / Hinglish / English (Phase 7a). Words arrive
 * already transliterated to Latin (दो → "do", पाँच → "paanch").
 */
import { loose } from './text';

const WORDS: Record<string, number> = {
  // English
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, dozen: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, single: 1, double: 2, half: 0.5,
  // Hindi / Hinglish (several spellings; loose() unifies most of the rest)
  ek: 1, ik: 1, do: 2, doh: 2, teen: 3, tin: 3, char: 4, chaar: 4,
  panch: 5, paanch: 5, panj: 5, chhe: 6, che: 6, chhah: 6, chah: 6, chhai: 6, chheh: 6,
  saat: 7, sat: 7, aath: 8, ath: 8, nau: 9, naw: 9, das: 10, dus: 10,
  gyarah: 11, gyara: 11, barah: 12, bara: 12, terah: 13, tera: 13, chaudah: 14, chauda: 14,
  pandrah: 15, pandra: 15, solah: 16, sola: 16, satrah: 17, satra: 17, atharah: 18, athara: 18,
  unnis: 19, unees: 19, bees: 20, bis: 20,
  aadha: 0.5, adha: 0.5, dedh: 1.5, derh: 1.5, dhai: 2.5, dhaai: 2.5, arhai: 2.5,
};

const BY_LOOSE = new Map<string, number>();
for (const [w, n] of Object.entries(WORDS)) {
  const k = loose(w);
  if (!BY_LOOSE.has(k)) BY_LOOSE.set(k, n);
}

/**
 * Words that are numbers only when right before a dish ("do zinger") —
 * after a dish they usually mean something else ("zinger do" = "give a
 * zinger", "no onion").
 */
export const AMBIGUOUS_AFTER = new Set(['do', 'ek', 'no', 'sat', 'tin', 'bis', 'bara', 'tera', 'single', 'double', 'half', 'che']);

/** Quantity for a token: "2", "2.5", "x2", "2x", or a number word. */
export function quantityOf(token: string): number | null {
  const t = token.toLowerCase();
  const digits = /^x?(\d+(?:\.\d+)?)x?$/.exec(t);
  if (digits) {
    const n = parseFloat(digits[1]);
    return n > 0 && n <= 999 ? n : null;
  }
  if (WORDS[t] !== undefined) return WORDS[t];
  // English "no" sounds like "nau" (9) but means no ("no onion").
  if (t === 'no' || t === 'na') return null;
  const l = loose(t);
  return BY_LOOSE.get(l) ?? null;
}

/** "das" → "10" etc., so "campa das" matches the dish "Campa 10". */
export function asDigitWord(token: string): string {
  const q = quantityOf(token);
  return q !== null && Number.isInteger(q) && !/^x|x$/.test(token) ? String(q) : token;
}
