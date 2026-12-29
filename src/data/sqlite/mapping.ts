// Converts a stored value (JSON) to table rows and back, losslessly.
import { BILL_ITEM_COLUMNS, coerce, type ColumnDef, type DocSpec } from './schema';
import type { SqlValue } from './driver';

export interface MappedRow {
  rowKey: string;
  position: number;
  /** Complete original record as JSON (null only for an empty-inner-object marker). */
  raw: string | null;
  k1?: string;
  k2?: string | null;
  /** Typed column values, in spec.columns order. */
  values: SqlValue[];
  /** bill_items rows (bills only), in BILL_ITEM_COLUMNS order. */
  children?: SqlValue[][];
}

const SEP = '\u001f';

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function typedValues(columns: ColumnDef[], rec: unknown, k1?: string, k2?: string): SqlValue[] {
  return columns.map((c) => {
    try {
      return coerce(c.type, c.get(rec, k1, k2));
    } catch {
      return null;
    }
  });
}

function billChildren(rec: any): SqlValue[][] {
  const items = rec && Array.isArray(rec.items) ? rec.items : [];
  return items
    .map((line: unknown, idx: number) => (isPlainObject(line) ? typedValues(BILL_ITEM_COLUMNS, line, String(idx)) : null))
    .filter((r: SqlValue[] | null): r is SqlValue[] => r !== null);
}

/**
 * Maps a parsed value to rows. Returns null if the value does not have the
 * expected shape; the caller then stores the whole value as raw text instead.
 */
export function mapDoc(spec: DocSpec, value: unknown): MappedRow[] | null {
  if (spec.shape === 'array') {
    if (!Array.isArray(value)) return null;
    if (!value.every(isPlainObject)) return null;
    const seen = new Map<string, number>();
    const len = value.length;
    return value.map((rec, i) => {
      let id: unknown;
      try {
        id = spec.identity ? spec.identity(rec) : (rec as any).id;
      } catch {
        id = undefined;
      }
      let rowKey = id === undefined || id === null || String(id) === '' ? `@${i}` : String(id);
      const n = (seen.get(rowKey) ?? 0) + 1;
      seen.set(rowKey, n);
      if (n > 1) rowKey = `${rowKey}#${n}`;
      const row: MappedRow = {
        rowKey,
        position: spec.order === 'fromEnd' ? i - len : i,
        raw: JSON.stringify(rec),
        values: typedValues(spec.columns, rec)
      };
      if (spec.table === 'bills') row.children = billChildren(rec);
      return row;
    });
  }

  if (!isPlainObject(value)) return null;

  if (spec.shape === 'object') {
    return Object.keys(value).map((k, i) => ({
      rowKey: k,
      position: i,
      raw: JSON.stringify(value[k]),
      k1: k,
      values: typedValues(spec.columns, value[k], k)
    }));
  }

  // object2: { k1: { k2: value } }
  const rows: MappedRow[] = [];
  for (const k1 of Object.keys(value)) {
    const inner = value[k1];
    if (!isPlainObject(inner)) return null;
    const innerKeys = Object.keys(inner);
    if (innerKeys.length === 0) {
      rows.push({ rowKey: k1 + SEP, position: rows.length, raw: null, k1, k2: null, values: spec.columns.map(() => null) });
      continue;
    }
    for (const k2 of innerKeys) {
      rows.push({
        rowKey: k1 + SEP + k2,
        position: rows.length,
        raw: JSON.stringify(inner[k2]),
        k1,
        k2,
        values: typedValues(spec.columns, inner[k2], k1, k2)
      });
    }
  }
  return rows;
}

export interface StoredRow {
  raw_json: string | null;
  k1?: string | null;
  k2?: string | null;
}

/** Rebuilds the value from rows already sorted by position. */
export function rebuildDoc(spec: DocSpec, rows: StoredRow[]): unknown {
  if (spec.shape === 'array') return rows.map((r) => JSON.parse(r.raw_json as string));
  if (spec.shape === 'object') {
    const obj: Record<string, unknown> = {};
    for (const r of rows) obj[r.k1 as string] = JSON.parse(r.raw_json as string);
    return obj;
  }
  const obj: Record<string, Record<string, unknown>> = {};
  for (const r of rows) {
    const k1 = r.k1 as string;
    if (!obj[k1]) obj[k1] = {};
    if (r.k2 !== null && r.k2 !== undefined) obj[k1][r.k2] = JSON.parse(r.raw_json as string);
  }
  return obj;
}

/** Canonical JSON text of a stored string, or null if it is not JSON. */
export function canonicalJson(raw: string): string | null {
  try {
    return JSON.stringify(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** cyrb53: fast 53-bit string hash for change detection (not security). */
export function hashText(str: string): string {
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16) + ':' + str.length;
}
