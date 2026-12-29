/**
 * Voice / typed bill parser v2 (Phase 7a).
 *
 * Input: one or more versions of what was said (speech engines return up to
 * 5 guesses), in Hindi script, Hinglish or English. Output: a bill draft
 * that is never saved by itself: each line says how sure the match is,
 * unclear lines offer alternatives, and words that matched nothing are
 * listed so the cashier can fix them with a tap.
 *
 * Examples that parse:
 *   "Rahul ka bill banao 2 zinger burger aur ek coke"
 *   "दो ज़िंगर बर्गर और तीन कोक, यूपीआई"
 *   "3 peri peri fries x2 wings khate mein Sameer ke"
 */
import type { MenuItem } from '../types';
import { buildAliasIndex, type AliasEntry, type AliasMap } from './aliases';
import { AMBIGUOUS_AFTER, asDigitWord, quantityOf } from './numbers';
import { loose, skeleton, tokenSimilarity, tokenize } from './text';

export type VoicePayment = 'CASH' | 'UPI' | 'KHATA';

export interface VoiceLine {
  item: MenuItem;
  qty: number;
  /** 0–1, how closely the words matched this dish's name or voice name. */
  confidence: number;
  /** The words that were heard for this line. */
  heard: string;
  /** Needs a look before saving. */
  uncertain: boolean;
  /** Why it is uncertain (shown to the cashier). */
  reason?: 'close-match' | 'two-dishes' | 'off-menu' | 'part-quantity';
  /** Other dishes it could be (when two dishes match about equally). */
  alternatives: MenuItem[];
}

export interface VoiceDraft {
  lines: VoiceLine[];
  customerName: string | null;
  payment: VoicePayment;
  /** false = no payment word heard; cash is assumed. */
  paymentHeard: boolean;
  /** Words that matched nothing (tap to fix). */
  unknown: string[];
  /** The version of what was said that was used. */
  transcript: string;
  /** True when the text asked for a bill (always true for voice). */
  billIntent: boolean;
}

/** Below this a word group is not taken as a dish at all. */
export const MATCH_MIN = 0.78;
/** Below this a matched line is marked "not sure". */
export const SURE_MIN = 0.9;

const STOP = new Set([
  'bill', 'invoice', 'banao', 'banado', 'bana', 'banaa', 'banana', 'banaye', 'bnao', 'de', 'dedo', 'dena', 'dijiye', 'dijie', 'dena', 'chahiye', 'chaiye',
  'please', 'plz', 'pls', 'aur', 'or', 'and', 'with', 'plus', 'ke', 'ka', 'ki', 'kaa', 'kee', 'liye', 'lie', 'mein', 'me', 'main', 'mai', 'add', 'karo', 'kar', 'kardo', 'karna',
  'likho', 'likh', 'likhdo', 'order', 'wala', 'wali', 'wale', 'vala', 'vali', 'vale', 'piece', 'pieces', 'pcs', 'pc', 'plate', 'plates', 'glass', 'bottle', 'x',
  'rs', 'rupaye', 'rupee', 'rupees', 'rupay', 'total', 'sir', 'bhai', 'bhaiya', 'ji', 'hai', 'hain', 'the', 'a', 'an', 'to', 'for', 'naam', 'name', 'customer', 'grahak',
  'ek', 'do', 'bhi', 'sath', 'saath', 'also', 'okay', 'ok', 'theek', 'thik', 'haan', 'han', 'yes', 'aap', 'hum', 'mujhe', 'humko', 'dijiyega', 'lao', 'laao', 'lana', 'dena', 'give', 'me',
  'payment', 'pay', 'paid', 'se', 'par', 'pe', 'by', 'via', 'through', 'khate', 'khaate', 'baad', 'later',
  'aaj', 'aj', 'kal', 'abhi', 'sab', 'sabka', 'mera', 'meri', 'mere', 'apna', 'apni', 'iska', 'uska', 'unka', 'inka', 'yeh', 'ye', 'woh', 'wo', 'is', 'us',
  'nahi', 'nahin', 'not', 'no', 'dega', 'denge', 'dunga', 'jama', 'udhaar', 'udhar',
]);

/** Payment words, compared loosely (khata = khaata = खाता). */
const PAYMENT_WORDS: [VoicePayment, string[]][] = [
  ['KHATA', ['khata', 'khaata', 'khate', 'khaate', 'udhaar', 'udhar', 'udar', 'udhari', 'credit', 'baad', 'later']],
  ['UPI', ['upi', 'yupiai', 'yupi', 'online', 'gpay', 'googlepay', 'google', 'phonepe', 'fonpe', 'paytm', 'scan', 'qr', 'bhim']],
  ['CASH', ['cash', 'kash', 'nakad', 'naqad', 'nagad', 'nakd', 'paise']],
];
const PAYMENT_BY_LOOSE = new Map<string, VoicePayment>();
for (const [p, words] of PAYMENT_WORDS) for (const w of words) PAYMENT_BY_LOOSE.set(loose(w), p);
// "u p i" spelled out, "पेटीएम" etc. arrive as separate tokens; joined forms are checked too.
const JOINED_PAYMENT = new Map<string, VoicePayment>([['upi', 'UPI'], ['gpay', 'UPI'], ['phonepe', 'UPI'], ['paytm', 'UPI'], ['googlepay', 'UPI']]);

const TRIGGERS = ['bill', 'invoice', 'banao', 'banado', 'bana', 'order', 'likho', 'likh', 'khata', 'khaata', 'udhaar', 'udhar', 'udar'];

function paymentOf(token: string): VoicePayment | null {
  return PAYMENT_BY_LOOSE.get(loose(token)) ?? null;
}

interface Match {
  start: number;
  end: number; // exclusive
  entry: AliasEntry;
  score: number;
  runnerUp?: { itemId: number; score: number };
}

function windowScore(words: string[], alias: string[]): number {
  let sum = 0;
  for (let k = 0; k < alias.length; k++) {
    const s = tokenSimilarity(words[k], alias[k]);
    if (s < 0.6) return 0;
    sum += s;
  }
  return sum / alias.length;
}

/** Best dish for the words starting at `i` (longest names first). */
function bestMatchAt(tokens: string[], i: number, index: AliasEntry[]): Match | null {
  let best: Match | null = null;
  const bestByItem = new Map<number, number>();
  for (const entry of index) {
    const n = entry.tokens.length;
    if (i + n > tokens.length) continue;
    const words = tokens.slice(i, i + n);
    // Quick skip: first word must look a bit alike.
    if (tokenSimilarity(words[0], entry.tokens[0]) < 0.6) continue;
    const score = windowScore(words, entry.tokens);
    if (score < MATCH_MIN) continue;
    // Prefer covering more words, then a higher score.
    const better = !best || n > best.end - best.start || (n === best.end - best.start && score > best.score + 1e-9);
    bestByItem.set(entry.itemId, Math.max(bestByItem.get(entry.itemId) ?? 0, score * (1 + n * 0.01)));
    if (better) best = { start: i, end: i + n, entry, score };
  }
  if (best) {
    const mine = bestByItem.get(best.entry.itemId) ?? 0;
    let runner: { itemId: number; score: number } | undefined;
    for (const [id, sc] of bestByItem) {
      if (id === best.entry.itemId) continue;
      if (!runner || sc > runner.score) runner = { itemId: id, score: sc };
    }
    if (runner && mine - runner.score < 0.03) best.runnerUp = runner;
  }
  return best;
}

/** Capitalises a heard name: "rahul" → "Rahul". */
function properName(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function looksLikeName(t: string): boolean {
  return /^[a-z]{2,20}$/.test(t) && !STOP.has(t) && quantityOf(t) === null && paymentOf(t) === null;
}

/** Parses one version of what was said. */
export function parseOne(text: string, menu: MenuItem[], index: AliasEntry[]): VoiceDraft {
  const raw = tokenize(text);
  // Number words → digits inside dish names ("campa das" = "Campa 10").
  const cmp = raw.map(asDigitWord);
  const used = new Array<boolean>(raw.length).fill(false);
  const byId = new Map(menu.map((m) => [m.id, m]));

  // 1. Payment: the last payment word wins ("cash nahi, UPI" → UPI).
  let payment: VoicePayment = 'CASH';
  let paymentHeard = false;
  for (let i = 0; i < raw.length; i++) {
    const joined2 = i + 1 < raw.length ? raw[i] + raw[i + 1] : '';
    const joined3 = i + 2 < raw.length ? raw[i] + raw[i + 1] + raw[i + 2] : '';
    const jp = JOINED_PAYMENT.get(joined3) ?? JOINED_PAYMENT.get(joined2);
    if (jp) {
      payment = jp;
      paymentHeard = true;
      const span = JOINED_PAYMENT.get(joined3) ? 3 : 2;
      for (let k = 0; k < span; k++) used[i + k] = true;
      continue;
    }
    const p = paymentOf(raw[i]);
    if (p && !(raw[i] === 'baad' && raw[i + 1] !== undefined && !['mein', 'me', 'main', 'mai', 'dega', 'denge', 'dunga'].includes(raw[i + 1]))) {
      payment = p;
      paymentHeard = true;
      used[i] = true;
    }
  }

  // 2. Dishes, left to right.
  const found: { match: Match; qty: number; qtyIdx: number | null }[] = [];
  for (let i = 0; i < raw.length; i++) {
    if (used[i] || STOP.has(raw[i]) && quantityOf(raw[i]) === null) continue;
    const m = bestMatchAt(cmp, i, index);
    if (!m) continue;
    // Quantity: right before ("do zinger", "2 zinger"), else right after if clear ("zinger 2", "zinger x2").
    let qty = 1;
    let qtyIdx: number | null = null;
    const before = i - 1;
    if (before >= 0 && !used[before] && quantityOf(raw[before]) !== null) {
      qty = quantityOf(raw[before])!;
      qtyIdx = before;
    } else {
      const after = m.end;
      if (after < raw.length && quantityOf(raw[after]) !== null && !AMBIGUOUS_AFTER.has(raw[after])) {
        // Not if that number starts the next dish ("zinger 2 coke" → 2 belongs to coke).
        const nextIsDish = bestMatchAt(cmp, after + 1, index) !== null;
        if (!nextIsDish || /^x\d|\dx$/.test(raw[after])) {
          qty = quantityOf(raw[after])!;
          qtyIdx = after;
        }
      }
    }
    for (let k = m.start; k < m.end; k++) used[k] = true;
    if (qtyIdx !== null) used[qtyIdx] = true;
    found.push({ match: m, qty, qtyIdx });
    i = m.end - 1;
  }

  // 3. Customer name: "<name> ka/ke/ki", "for <name>", "naam <name>".
  let customerName: string | null = null;
  for (let i = 0; i < raw.length && !customerName; i++) {
    if (used[i]) continue;
    const next = raw[i + 1];
    const prev = raw[i - 1];
    if (next && ['ka', 'ke', 'ki'].includes(loose(next)) && looksLikeName(raw[i])) {
      customerName = properName(raw[i]);
      used[i] = true;
    } else if (prev && ['for', 'naam', 'name', 'customer'].includes(prev) && looksLikeName(raw[i])) {
      customerName = properName(raw[i]);
      used[i] = true;
    }
  }

  // 4. Merge repeats and build lines.
  const lines: VoiceLine[] = [];
  for (const f of found) {
    const item = byId.get(f.match.entry.itemId);
    if (!item) continue;
    const heard = raw.slice(f.match.start, f.match.end).join(' ');
    const existing = lines.find((l) => l.item.id === item.id);
    if (existing) {
      existing.qty += f.qty;
      existing.heard += `, ${heard}`;
      existing.confidence = Math.min(existing.confidence, f.match.score);
      continue;
    }
    const alt = f.match.runnerUp ? byId.get(f.match.runnerUp.itemId) : undefined;
    let reason: VoiceLine['reason'];
    if (alt) reason = 'two-dishes';
    else if (!item.isAvailable) reason = 'off-menu';
    else if (f.match.score < SURE_MIN) reason = 'close-match';
    else if (!Number.isInteger(f.qty)) reason = 'part-quantity';
    lines.push({
      item,
      qty: f.qty,
      confidence: Math.round(f.match.score * 100) / 100,
      heard,
      uncertain: reason !== undefined,
      reason,
      alternatives: alt ? [alt] : [],
    });
  }
  for (const l of lines) {
    if (!l.uncertain && !Number.isInteger(l.qty)) {
      l.uncertain = true;
      l.reason = 'part-quantity';
    }
  }

  // 5. Words nobody used.
  const unknown: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    if (used[i] || STOP.has(raw[i]) || quantityOf(raw[i]) !== null) continue;
    if (raw[i].length < 2) continue;
    unknown.push(raw[i]);
  }

  const lowerTokens = raw.map(loose);
  const billIntent = TRIGGERS.some((t) => lowerTokens.includes(loose(t))) || (lines.length > 0 && found.some((f) => f.qtyIdx !== null));

  return { lines, customerName, payment, paymentHeard, unknown, transcript: text, billIntent };
}

function draftScore(d: VoiceDraft): number {
  const matched = d.lines.reduce((s, l) => s + l.confidence * (l.heard.split(/[ ,]+/).length), 0);
  return matched - d.unknown.length * 0.6 - d.lines.filter((l) => l.uncertain).length * 0.2;
}

/**
 * Parses every version of what was said and keeps the one that matches the
 * menu best (more dish words matched, fewer unknown words).
 */
export function parseVoiceBill(alternatives: string[], menu: MenuItem[], custom: AliasMap = {}): VoiceDraft | null {
  const texts = alternatives.map((t) => t.trim()).filter(Boolean);
  if (!texts.length || !menu.length) return null;
  const index = buildAliasIndex(menu, custom);
  let best: VoiceDraft | null = null;
  let bestScore = -Infinity;
  for (const t of texts) {
    const d = parseOne(t, menu, index);
    const sc = draftScore(d);
    if (sc > bestScore + 1e-9) {
      best = d;
      bestScore = sc;
    }
  }
  return best;
}

const QUESTION_LIST = [
  'kitna', 'kitne', 'kitni', 'kya', 'kyun', 'kyon', 'kyu', 'kaun', 'kaunsa', 'kaunsi', 'kaise', 'kab',
  'profit', 'munafa', 'margin', 'sales', 'sale', 'bike', 'bika', 'price', 'rate', 'sabse', 'how', 'what', 'why', 'which'
];
const QUESTION_WORDS = new Set(QUESTION_LIST.map(loose));
/** Consonant forms catch Hindi-script spellings ("कितने" = "kitane"). Words under 5 letters must match exactly. */
const QUESTION_SKELETONS = new Set(QUESTION_LIST.filter((w) => w.length >= 5).map(skeleton));

/**
 * Phase 7b: spoken text is a bill when the parser saw a bill (trigger word or a
 * quantity), or when it names dishes and is not a question. So "zinger burger
 * aur coke" is a bill, "zinger burger ka profit kitna hai" is a question.
 */
export function isVoiceBill(d: VoiceDraft): boolean {
  if (d.billIntent) return true;
  if (d.lines.length === 0) return false;
  const words = tokenize(d.transcript);
  return !words.some((w) => QUESTION_WORDS.has(loose(w)) || (w.length >= 5 && QUESTION_SKELETONS.has(skeleton(w))));
}

/** Dishes that sound most like a word (for the "tap to fix" picker). */
export function suggestDishes(word: string, menu: MenuItem[], custom: AliasMap = {}, limit = 5): MenuItem[] {
  const index = buildAliasIndex(menu, custom);
  const t = asDigitWord(tokenize(word)[0] ?? word);
  const best = new Map<number, number>();
  for (const e of index) {
    // Words that start with a different sound are weaker guesses (lassi ≠ classic).
    const s = Math.max(...e.tokens.map((a) => tokenSimilarity(t, a) * (skeleton(a)[0] === skeleton(t)[0] ? 1 : 0.8)));
    if (s > (best.get(e.itemId) ?? 0)) best.set(e.itemId, s);
  }
  const byId = new Map(menu.map((m) => [m.id, m]));
  return [...best.entries()]
    .filter(([, s]) => s >= 0.6)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => byId.get(id)!)
    .filter(Boolean);
}
