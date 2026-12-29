/**
 * Text clean-up for voice / typed bills (Phase 7a).
 *
 * Android speech recognition in Hindi returns Devanagari ("दो ज़िंगर बर्गर"),
 * in English it returns Latin ("2 zinger burger"), and Hinglish speakers type
 * either. Everything is turned into plain lowercase Latin tokens first, then
 * compared with two "loose" forms so spelling and script differences do not
 * matter:
 * - loose: common sound spellings unified (z→s, ph→f, w→v, aa→a, ee→i, …)
 * - skeleton: consonants only (zinger / zingar / ज़िंगर → "sngr")
 */

// ---------------------------------------------------------------- Devanagari → Latin

const CONSONANTS: Record<string, string> = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n',
  'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
  'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm',
  'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
  // precomposed nukta letters
  'क़': 'q', 'ख़': 'kh', 'ग़': 'g', 'ज़': 'z', 'ड़': 'r', 'ढ़': 'rh', 'फ़': 'f', 'य़': 'y',
};

/** Consonant + nukta (U+093C) written as two characters. */
const NUKTA_FORMS: Record<string, string> = { 'क': 'q', 'ख': 'kh', 'ग': 'g', 'ज': 'z', 'ड': 'r', 'ढ': 'rh', 'फ': 'f', 'य': 'y' };

const VOWELS: Record<string, string> = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ऋ': 'ri',
  'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o', 'ऍ': 'e',
};

const MATRAS: Record<string, string> = {
  'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri',
  'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e',
};

const VIRAMA = '्';
const NUKTA = '़';
const NASAL: Record<string, string> = { 'ं': 'n', 'ँ': 'n', 'ः': 'h' };
const DIGITS: Record<string, string> = {
  '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
};

const isDevanagari = (ch: string) => ch >= '\u0900' && ch <= '\u097F';

/**
 * Simple Hindi → Latin transliteration: good enough to compare sounds, not
 * for display. The silent final "a" is dropped (राहुल → rahul, not rahula).
 */
export function transliterate(input: string): string {
  const chars = Array.from(input.normalize('NFC'));
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (DIGITS[ch]) {
      out += DIGITS[ch];
      continue;
    }
    if (!isDevanagari(ch)) {
      out += ch;
      continue;
    }
    if (VOWELS[ch]) {
      out += VOWELS[ch];
      continue;
    }
    if (NASAL[ch]) {
      out += NASAL[ch];
      continue;
    }
    let cons = CONSONANTS[ch];
    if (cons === undefined) continue; // danda, avagraha, other marks
    let j = i + 1;
    if (chars[j] === NUKTA) {
      cons = NUKTA_FORMS[ch] ?? cons;
      j += 1;
    }
    const next = chars[j];
    if (next === VIRAMA) {
      out += cons;
      i = j;
    } else if (next !== undefined && MATRAS[next]) {
      out += cons + MATRAS[next];
      i = j;
    } else {
      // Inherent "a", dropped at the end of a word.
      const after = chars[j];
      const wordEnds = after === undefined || !isDevanagari(after) || after === '।';
      const nasalNext = after !== undefined && NASAL[after] !== undefined;
      out += cons + (wordEnds && !nasalNext ? '' : 'a');
      i = j - 1;
    }
  }
  return out;
}

// ---------------------------------------------------------------- tokens

/** Lowercase Latin tokens; "2zinger" → "2 zinger", "x2" kept as one token. */
export function tokenize(input: string): string[] {
  const latin = transliterate(input).toLowerCase();
  return latin
    .replace(/[’'`]/g, '')
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/([a-wyz])(\d)/g, '$1 $2')
    .replace(/[^a-z0-9.\s]/g, ' ')
    .replace(/(^|\s)\.+|\.+(\s|$)/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

// ---------------------------------------------------------------- loose forms

/** Sound-alike spelling: zinger / jinger / zingar end up close; pizza = piza = pijja. */
export function loose(token: string): string {
  let t = token.toLowerCase();
  if (/^\d+(\.\d+)?$/.test(t)) return t;
  t = t
    .replace(/chh/g, 'ch')
    .replace(/ph/g, 'f')
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'g')
    .replace(/bh/g, 'b')
    .replace(/dh/g, 'd')
    .replace(/th/g, 't')
    .replace(/sh/g, 's')
    .replace(/ck/g, 'k')
    .replace(/q/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/z/g, 's')
    .replace(/w/g, 'v')
    .replace(/c(?!h)/g, 'k')
    .replace(/ee|ii|ie/g, 'i')
    .replace(/oo|uu|ou/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/ai|ei|ay/g, 'e')
    .replace(/au|aw/g, 'o')
    .replace(/y$/, 'i')
    .replace(/(.)\1+/g, '$1');
  // Silent English final "e": coke = कोक (kok), cheese = चीज़ (chis).
  if (t.length > 3) t = t.replace(/([^aeiou])e$/, '$1');
  return t;
}

/** Consonants only, after loose(): zinger → sngr, bargar → brgr. */
export function skeleton(token: string): string {
  const l = loose(token);
  if (/^\d/.test(l)) return l;
  // j / z / s are often swapped in speech ("jinger" = "zinger").
  const s = l.replace(/(?<!c)h/g, '').replace(/j/g, 's').replace(/[aeiou]/g, '').replace(/(.)\1+/g, '$1');
  return s || l;
}

/** Levenshtein distance (small strings). */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

function ratio(a: string, b: string): number {
  const m = Math.max(a.length, b.length);
  return m === 0 ? 1 : 1 - editDistance(a, b) / m;
}

/**
 * How alike two words sound, 0–1. Numbers must match exactly. Very short
 * words must match closely (so "do" never becomes "coke").
 */
export function tokenSimilarity(heard: string, expected: string): number {
  if (heard === expected) return 1;
  const isNum = (t: string) => /^\d/.test(t);
  if (isNum(heard) || isNum(expected)) return heard === expected ? 1 : 0;
  const la = loose(heard);
  const lb = loose(expected);
  if (la === lb) return 0.97;
  const looseScore = ratio(la, lb);
  const sa = skeleton(heard);
  const sb = skeleton(expected);
  // Consonant match is strong evidence only for words with enough consonants.
  const skelScore = sa.length >= 3 && sb.length >= 3 ? (sa === sb ? 0.93 : ratio(sa, sb) * 0.9) : 0;
  const score = Math.max(looseScore, skelScore);
  return Math.min(la.length, lb.length) <= 2 && score < 1 ? score * 0.6 : score;
}
