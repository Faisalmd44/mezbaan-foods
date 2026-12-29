/**
 * Voice names ("aliases") for menu items (Phase 7a).
 *
 * Auto aliases: every run of words from the dish name that belongs to this
 * dish only. "Chicken Zinger Burger" gets "zinger", "zinger burger",
 * "chicken zinger", … but not "burger" or "chicken" (other dishes have them).
 * Number words count as digits, so "Campa 10" also answers to "campa das".
 *
 * Custom aliases: Admins add their own in Menu (e.g. "ZB" or "zingar").
 * Stored under KEYS.MENU_ALIASES as { [menuItemId]: string[] }; included in
 * backups and the SQLite copy like other business data.
 */
import type { MenuItem } from '../types';
import { readJson, writeJson } from '../data/persistence';
import { KEYS } from '../data/keys';
import { appendAudit } from '../audit/audit';
import { tokenize } from './text';
import { asDigitWord } from './numbers';

export type AliasMap = Record<string, string[]>;

export const MAX_ALIASES_PER_ITEM = 10;
export const MAX_ALIAS_LENGTH = 40;

/** Words that never make a voice name on their own. */
const FILLER = new Set(['and', 'with', 'the', 'of', 'mezbaan', 'special', 'combo', 'new']);

/** Dish name → comparable tokens (number words → digits). */
export function nameTokens(name: string): string[] {
  return tokenize(name).map(asDigitWord);
}

function ngrams(tokens: string[]): string[] {
  const out: string[] = [];
  for (let n = tokens.length; n >= 1; n--) {
    for (let i = 0; i + n <= tokens.length; i++) out.push(tokens.slice(i, i + n).join(' '));
  }
  return out;
}

/** Auto voice names for each item (unique to it among the given menu). */
export function autoAliases(menu: Pick<MenuItem, 'id' | 'name'>[]): Map<number, string[]> {
  const grams = new Map<number, string[]>();
  const owners = new Map<string, Set<number>>();
  for (const item of menu) {
    const g = [...new Set(ngrams(nameTokens(item.name)))];
    grams.set(item.id, g);
    for (const p of g) {
      if (!owners.has(p)) owners.set(p, new Set());
      owners.get(p)!.add(item.id);
    }
  }
  const out = new Map<number, string[]>();
  for (const item of menu) {
    const full = nameTokens(item.name).join(' ');
    const list = (grams.get(item.id) ?? []).filter((p) => {
      if (p === full) return true;
      if (owners.get(p)!.size > 1) return false;
      const words = p.split(' ');
      if (words.every((w) => /^\d+$/.test(w) || FILLER.has(w))) return false;
      if (words.length === 1 && words[0].length < 3) return false;
      return true;
    });
    out.set(item.id, list);
  }
  return out;
}

export function loadCustomAliases(): AliasMap {
  const raw = readJson<unknown>(KEYS.MENU_ALIASES, {});
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: AliasMap = {};
  for (const [id, list] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(list)) out[id] = list.filter((x): x is string => typeof x === 'string' && x.trim() !== '');
  }
  return out;
}

/** Normalised form used to compare aliases ("Zingar  Burger" = "zingar burger"). */
export function aliasKey(text: string): string {
  return nameTokens(text).join(' ');
}

export type AliasResult = { ok: true; aliases: string[] } | { ok: false; error: string };

/** Checks and saves one item's custom aliases. */
export function setCustomAliases(item: Pick<MenuItem, 'id' | 'name'>, wanted: string[], menu: Pick<MenuItem, 'id' | 'name'>[]): AliasResult {
  const all = loadCustomAliases();
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const w of wanted) {
    const text = w.trim().replace(/\s+/g, ' ');
    if (!text) continue;
    if (text.length > MAX_ALIAS_LENGTH) return { ok: false, error: `"${text.slice(0, 20)}…" is too long (max ${MAX_ALIAS_LENGTH} letters).` };
    const key = aliasKey(text);
    if (!key) return { ok: false, error: `"${text}" has no letters or numbers.` };
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(text);
  }
  if (cleaned.length > MAX_ALIASES_PER_ITEM) return { ok: false, error: `At most ${MAX_ALIASES_PER_ITEM} voice names per item.` };

  // A voice name may belong to one dish only.
  const auto = autoAliases(menu);
  for (const text of cleaned) {
    const key = aliasKey(text);
    for (const other of menu) {
      if (other.id === item.id) continue;
      const otherKeys = new Set([aliasKey(other.name), ...(auto.get(other.id) ?? []), ...(all[String(other.id)] ?? []).map(aliasKey)]);
      if (otherKeys.has(key)) return { ok: false, error: `"${text}" already means ${other.name}.` };
    }
  }

  const before = all[String(item.id)] ?? [];
  if (cleaned.length) all[String(item.id)] = cleaned;
  else delete all[String(item.id)];
  writeJson(KEYS.MENU_ALIASES, all);
  appendAudit('menu.aliases', { target: item.name, details: { itemId: item.id, from: before.join(', ') || '—', to: cleaned.join(', ') || '—' } });
  return { ok: true, aliases: cleaned };
}

export interface AliasEntry {
  itemId: number;
  /** Comparable tokens of the voice name. */
  tokens: string[];
  source: 'name' | 'auto' | 'custom';
}

/** Every voice name of every dish, longest first (used by the matcher). */
export function buildAliasIndex(menu: Pick<MenuItem, 'id' | 'name'>[], custom: AliasMap = {}): AliasEntry[] {
  const auto = autoAliases(menu);
  const entries: AliasEntry[] = [];
  for (const item of menu) {
    const full = aliasKey(item.name);
    const seen = new Set<string>();
    const push = (key: string, source: AliasEntry['source']) => {
      if (!key || seen.has(key)) return;
      seen.add(key);
      entries.push({ itemId: item.id, tokens: key.split(' '), source });
    };
    push(full, 'name');
    for (const a of auto.get(item.id) ?? []) push(a, 'auto');
    for (const c of custom[String(item.id)] ?? []) push(aliasKey(c), 'custom');
  }
  return entries.sort((a, b) => b.tokens.length - a.tokens.length);
}
