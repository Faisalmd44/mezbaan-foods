// SQLite store for the business data.
//
// Phase 2b/2c: localStorage was the source of truth and SQLite a verified copy.
// Phase 2d: SQLite is the main store. localStorage keeps a copy while it fits;
// docs.ls_copy = 'stale' marks keys whose localStorage copy is older.
//
// The mirror:
// 1. importAll(): copies every business key into SQLite in ONE transaction.
// 2. verify(): reads everything back and checks it rebuilds the exact same
//    data, plus row counts and paise totals per table.
// 3. While the app runs: after each storage write, writes only the changed
//    rows (diff) and the key's hash, in one transaction.
// 4. On later launches: checkAndRepair() compares each key's hash with
//    SQLite and rewrites any key that is out of date (e.g. app was killed
//    before a mirror write finished).
import { BILL_ITEMS_TABLE, BILL_ITEM_COLUMNS, DEFAULT_BUSINESS_ID, DOC_SPECS, SCHEMA_VERSION, SPEC_BY_KEY, schemaBatches, type DocSpec } from './schema';
import { canonicalJson, hashText, mapDoc, rebuildDoc, type MappedRow, type StoredRow } from './mapping';
import type { SqlBatch, SqlDriver, SqlValue } from './driver';
import { isBusinessKey } from '../keys';

export interface KeySource {
  getItem(key: string): string | null;
  keys(): string[];
}

interface DocSnapshot {
  key: string;
  present: boolean;
  mode: 'rows' | 'raw';
  /** canonical JSON (rows mode) or the exact stored string (raw mode) */
  text: string;
  hash: string;
  spec?: DocSpec;
  rows?: MappedRow[];
}

interface DocState {
  mode: 'rows' | 'raw';
  hash: string;
  lsStale: boolean;
  rows?: Map<string, MappedRow>;
}

export interface TableCheck {
  table: string;
  expectedRows: number;
  actualRows: number;
  sums: Record<string, { expected: number; actual: number }>;
  ok: boolean;
}

export interface VerifyReport {
  ok: boolean;
  problems: string[];
  docs: { key: string; mode: 'rows' | 'raw'; ok: boolean }[];
  tables: TableCheck[];
}

/** Strings longer than this are read back in pieces (Android cursor rows are limited to ~2 MB). */
const CHUNK_CHARS = 400_000;

export function snapshotDoc(key: string, raw: string | null): DocSnapshot {
  if (raw === null) return { key, present: false, mode: 'raw', text: '', hash: '' };
  const spec = SPEC_BY_KEY.get(key);
  if (spec) {
    const canon = canonicalJson(raw);
    if (canon !== null) {
      const rows = mapDoc(spec, JSON.parse(canon));
      if (rows) return { key, present: true, mode: 'rows', text: canon, hash: hashText(canon), spec, rows };
    }
  }
  return { key, present: true, mode: 'raw', text: raw, hash: hashText(raw), spec };
}

/** Collects statements, merging consecutive uses of the same SQL into one batch. */
class Batches {
  readonly list: SqlBatch[] = [];
  add(sql: string, params?: SqlValue[]): void {
    const last = this.list[this.list.length - 1];
    if (params === undefined) {
      this.list.push({ sql });
    } else if (last && last.sql === sql && last.rows) {
      last.rows.push(params);
    } else {
      this.list.push({ sql, rows: [params] });
    }
  }
}

function keyCols(spec: DocSpec): string[] {
  return [spec.k1Col, spec.k2Col].filter((c): c is string => Boolean(c));
}

function insertRowSql(spec: DocSpec): string {
  const cols = ['business_id', 'row_key', 'position', 'raw_json', ...keyCols(spec), ...spec.columns.map((c) => c.name)];
  return `INSERT OR REPLACE INTO ${spec.table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
}

const INSERT_BILL_ITEM_SQL = `INSERT OR REPLACE INTO ${BILL_ITEMS_TABLE} (business_id, bill_row_key, ${BILL_ITEM_COLUMNS.map((c) => c.name).join(', ')}) VALUES (?, ?, ${BILL_ITEM_COLUMNS.map(() => '?').join(', ')})`;
const UPSERT_DOC_SQL = 'INSERT OR REPLACE INTO docs (business_id, key, mode, raw_value, hash, updated_at, ls_copy) VALUES (?, ?, ?, ?, ?, ?, ?)';
const RETRY_DELAYS_MS = [500, 1000, 2000, 5000, 10000, 30000];

export class SqliteMirror {
  private state = new Map<string, DocState>();
  private pending = new Set<string>();
  private started = false;
  private draining: Promise<void> | null = null;
  private writeFailures = 0;
  private paused = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private isLsStale: (key: string) => boolean = () => false;
  disabled = false;

  constructor(
    private readonly db: SqlDriver,
    private readonly source: KeySource,
    private readonly businessId: string = DEFAULT_BUSINESS_ID,
    private readonly log: Pick<Console, 'info' | 'warn' | 'error'> = console
  ) {}

  // ---------- setup ----------

  /**
   * Creates tables (v2) and upgrades a v1 database: adds docs.ls_copy with
   * default 'current'. No existing row is changed.
   */
  async migrate(): Promise<void> {
    await this.db.execute(schemaBatches());
    const cols = await this.db.query<{ name: string }>('PRAGMA table_info(docs)');
    if (!cols.some((c) => c.name === 'ls_copy')) {
      await this.db.execute([{ sql: "ALTER TABLE docs ADD COLUMN ls_copy TEXT NOT NULL DEFAULT 'current'" }]);
    }
    // Typed columns added in later versions (nullable; raw_json stays the source).
    // Existing rows get them filled when the row next changes.
    for (const spec of DOC_SPECS) {
      const have = new Set((await this.db.query<{ name: string }>(`PRAGMA table_info(${spec.table})`)).map((c) => c.name));
      const missing = spec.columns.filter((c) => !have.has(c.name));
      if (missing.length) await this.db.execute(missing.map((c) => ({ sql: `ALTER TABLE ${spec.table} ADD COLUMN ${c.name} ${c.type}` })));
    }
    await this.db.execute([{ sql: "INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)", rows: [[String(SCHEMA_VERSION)]] }]);
  }

  /** Tells the mirror which keys have an out-of-date localStorage copy (Phase 2d). */
  setLsStaleProvider(fn: (key: string) => boolean): void {
    this.isLsStale = fn;
  }

  async getMeta(key: string): Promise<string | null> {
    const rows = await this.db.query<{ value: string | null }>('SELECT value FROM meta WHERE key = ?', [key]);
    return rows[0]?.value ?? null;
  }

  async setMeta(key: string, value: string): Promise<void> {
    await this.db.execute([{ sql: 'INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', rows: [[key, value]] }]);
  }

  async logEvent(kind: string, ok: boolean, report: unknown): Promise<void> {
    try {
      await this.db.execute([
        { sql: 'INSERT INTO import_log (at, kind, ok, report_json) VALUES (?, ?, ?, ?)', rows: [[Date.now(), kind, ok ? 1 : 0, JSON.stringify(report)]] }
      ]);
    } catch (e) {
      this.log.warn('[sqlite] could not write import_log', e);
    }
  }

  businessKeys(): string[] {
    return this.source.keys().filter(isBusinessKey).sort();
  }

  // ---------- statement builders ----------

  private rowParams(spec: DocSpec, row: MappedRow): SqlValue[] {
    const keys: SqlValue[] = [];
    if (spec.k1Col) keys.push(row.k1 ?? null);
    if (spec.k2Col) keys.push(row.k2 ?? null);
    return [this.businessId, row.rowKey, row.position, row.raw, ...keys, ...row.values];
  }

  private writeRow(b: Batches, spec: DocSpec, row: MappedRow, withChildren: boolean): void {
    b.add(insertRowSql(spec), this.rowParams(spec, row));
    if (withChildren && spec.table === 'bills') {
      b.add(`DELETE FROM ${BILL_ITEMS_TABLE} WHERE business_id = ? AND bill_row_key = ?`, [this.businessId, row.rowKey]);
      for (const child of row.children || []) b.add(INSERT_BILL_ITEM_SQL, [this.businessId, row.rowKey, ...child]);
    }
  }

  private deleteRow(b: Batches, spec: DocSpec, rowKey: string): void {
    b.add(`DELETE FROM ${spec.table} WHERE business_id = ? AND row_key = ?`, [this.businessId, rowKey]);
    if (spec.table === 'bills') {
      b.add(`DELETE FROM ${BILL_ITEMS_TABLE} WHERE business_id = ? AND bill_row_key = ?`, [this.businessId, rowKey]);
    }
  }

  private clearSpec(b: Batches, spec: DocSpec): void {
    b.add(`DELETE FROM ${spec.table} WHERE business_id = ?`, [this.businessId]);
    if (spec.table === 'bills') b.add(`DELETE FROM ${BILL_ITEMS_TABLE} WHERE business_id = ?`, [this.businessId]);
  }

  private writeDocRow(b: Batches, snap: DocSnapshot): void {
    if (!snap.present) {
      b.add('DELETE FROM docs WHERE business_id = ? AND key = ?', [this.businessId, snap.key]);
      return;
    }
    const lsCopy = this.isLsStale(snap.key) ? 'stale' : 'current';
    b.add(UPSERT_DOC_SQL, [this.businessId, snap.key, snap.mode, snap.mode === 'raw' ? snap.text : null, snap.hash, Date.now(), lsCopy]);
  }

  /** Rewrites one key completely. */
  private fullRewrite(b: Batches, snap: DocSnapshot): void {
    const spec = SPEC_BY_KEY.get(snap.key);
    if (spec) this.clearSpec(b, spec);
    if (snap.present && snap.mode === 'rows' && spec) {
      for (const row of snap.rows || []) this.writeRow(b, spec, row, true);
    }
    this.writeDocRow(b, snap);
  }

  /** Writes only what changed since `prev`; falls back to a full rewrite. */
  private diffWrite(b: Batches, prev: DocState | undefined, snap: DocSnapshot): void {
    const spec = SPEC_BY_KEY.get(snap.key);
    if (!prev || !spec || !snap.present || prev.mode !== 'rows' || snap.mode !== 'rows' || !prev.rows) {
      this.fullRewrite(b, snap);
      return;
    }
    if (prev.hash === snap.hash) {
      // Same data; only rewrite the docs row if the localStorage-copy flag changed.
      if (prev.lsStale !== this.isLsStale(snap.key)) this.writeDocRow(b, snap);
      return;
    }
    const next = new Map((snap.rows || []).map((r) => [r.rowKey, r]));
    for (const oldKey of prev.rows.keys()) {
      if (!next.has(oldKey)) this.deleteRow(b, spec, oldKey);
    }
    for (const row of next.values()) {
      const old = prev.rows.get(row.rowKey);
      const contentChanged = !old || old.raw !== row.raw;
      if (contentChanged || old.position !== row.position) this.writeRow(b, spec, row, contentChanged);
    }
    this.writeDocRow(b, snap);
  }

  private stateOf(snap: DocSnapshot): DocState | undefined {
    if (!snap.present) return undefined;
    return {
      mode: snap.mode,
      hash: snap.hash,
      lsStale: this.isLsStale(snap.key),
      rows: snap.mode === 'rows' ? new Map((snap.rows || []).map((r) => [r.rowKey, r])) : undefined
    };
  }

  private setState(snap: DocSnapshot): void {
    const st = this.stateOf(snap);
    if (st) this.state.set(snap.key, st);
    else this.state.delete(snap.key);
  }

  // ---------- one-time import ----------

  /** Copies every business key into SQLite in one transaction (clears this business's rows first). */
  async importAll(): Promise<Map<string, DocSnapshot>> {
    const snaps = new Map<string, DocSnapshot>();
    for (const key of this.businessKeys()) snaps.set(key, snapshotDoc(key, this.source.getItem(key)));

    const b = new Batches();
    for (const spec of DOC_SPECS) this.clearSpec(b, spec);
    b.add('DELETE FROM docs WHERE business_id = ?', [this.businessId]);
    for (const snap of snaps.values()) {
      const spec = SPEC_BY_KEY.get(snap.key);
      if (snap.mode === 'rows' && spec) for (const row of snap.rows || []) this.writeRow(b, spec, row, true);
      this.writeDocRow(b, snap);
    }
    await this.db.execute(b.list);

    this.state.clear();
    for (const snap of snaps.values()) this.setState(snap);
    return snaps;
  }

  // ---------- verification ----------

  /** Reads a long text column in pieces. `fromWhere` is e.g. "docs WHERE business_id = ? AND key = ?". */
  private async readChunked(column: string, fromWhere: string, params: string[], length: number): Promise<string> {
    let out = '';
    for (let start = 1; start <= length; start += CHUNK_CHARS) {
      const rows = await this.db.query<{ part: string | null }>(
        `SELECT substr(${column}, CAST(? AS INTEGER), CAST(? AS INTEGER)) AS part FROM ${fromWhere}`,
        [String(start), String(CHUNK_CHARS), ...params]
      );
      out += rows[0]?.part ?? '';
    }
    return out;
  }

  private async readSpecRows(spec: DocSpec): Promise<StoredRow[]> {
    const k1 = spec.k1Col ? `${spec.k1Col} AS k1` : 'NULL AS k1';
    const k2 = spec.k2Col ? `${spec.k2Col} AS k2` : 'NULL AS k2';
    const rows = await this.db.query<{ row_key: string; raw_json: string | null; raw_len: number | null; k1: string | null; k2: string | null }>(
      `SELECT row_key, CASE WHEN length(raw_json) > ${CHUNK_CHARS} THEN NULL ELSE raw_json END AS raw_json, length(raw_json) AS raw_len, ${k1}, ${k2} FROM ${spec.table} WHERE business_id = ? ORDER BY position, row_key`,
      [this.businessId]
    );
    for (const r of rows) {
      if (r.raw_json === null && r.raw_len !== null && Number(r.raw_len) > CHUNK_CHARS) {
        r.raw_json = await this.readChunked('raw_json', `${spec.table} WHERE business_id = ? AND row_key = ?`, [this.businessId, r.row_key], Number(r.raw_len));
      }
    }
    return rows;
  }

  /** Reads everything back from SQLite and compares it with the snapshot that was imported. */
  async verify(snaps: Map<string, DocSnapshot>): Promise<VerifyReport> {
    const problems: string[] = [];
    const docsReport: VerifyReport['docs'] = [];
    const tables: TableCheck[] = [];

    const storedDocs = await this.db.query<{ key: string; mode: string; hash: string; raw_len: number | null }>(
      'SELECT key, mode, hash, length(raw_value) AS raw_len FROM docs WHERE business_id = ?',
      [this.businessId]
    );
    const storedByKey = new Map(storedDocs.map((d) => [d.key, d]));
    const presentKeys = [...snaps.values()].filter((s) => s.present).map((s) => s.key);
    for (const d of storedDocs) if (!snaps.get(d.key)?.present) problems.push(`unexpected key in SQLite: ${d.key}`);

    for (const key of presentKeys) {
      const snap = snaps.get(key)!;
      const stored = storedByKey.get(key);
      let ok = Boolean(stored && stored.mode === snap.mode && stored.hash === snap.hash);
      if (ok && snap.mode === 'raw') {
        const len = Number(stored!.raw_len ?? 0);
        const text = await this.readChunked('raw_value', 'docs WHERE business_id = ? AND key = ?', [this.businessId, key], len);
        ok = text === snap.text;
      } else if (ok && snap.spec) {
        const rows = await this.readSpecRows(snap.spec);
        ok = JSON.stringify(rebuildDoc(snap.spec, rows)) === snap.text;
      }
      if (!ok) problems.push(`data mismatch for ${key}`);
      docsReport.push({ key, mode: snap.mode, ok });
    }

    // Row counts and money totals per table.
    for (const spec of DOC_SPECS) {
      const snap = snaps.get(spec.key);
      const rows = snap?.present && snap.mode === 'rows' ? snap.rows || [] : [];
      const moneyCols = spec.columns.map((c, i) => ({ c, i })).filter(({ c }) => c.name.endsWith('_paise'));
      const sumSql = moneyCols.map(({ c }) => `SUM(${c.name}) AS ${c.name}`);
      const [actual] = await this.db.query<Record<string, SqlValue>>(
        `SELECT COUNT(*) AS n${sumSql.length ? ', ' + sumSql.join(', ') : ''} FROM ${spec.table} WHERE business_id = ?`,
        [this.businessId]
      );
      const sums: TableCheck['sums'] = {};
      let ok = Number(actual?.n ?? 0) === rows.length;
      for (const { c, i } of moneyCols) {
        const expected = rows.reduce((s, r) => s + (typeof r.values[i] === 'number' ? (r.values[i] as number) : 0), 0);
        const act = Number(actual?.[c.name] ?? 0);
        sums[c.name] = { expected, actual: act };
        if (expected !== act) ok = false;
      }
      if (!ok) problems.push(`count/total mismatch in ${spec.table}`);
      tables.push({ table: spec.table, expectedRows: rows.length, actualRows: Number(actual?.n ?? 0), sums, ok });
    }

    // Bill lines.
    const billSnap = [...snaps.values()].find((s) => s.spec?.table === 'bills');
    const lines = billSnap?.present && billSnap.mode === 'rows' ? (billSnap.rows || []).flatMap((r) => r.children || []) : [];
    const totalIdx = BILL_ITEM_COLUMNS.findIndex((c) => c.name === 'line_total_paise');
    const [li] = await this.db.query<Record<string, SqlValue>>(
      `SELECT COUNT(*) AS n, SUM(line_total_paise) AS line_total_paise FROM ${BILL_ITEMS_TABLE} WHERE business_id = ?`,
      [this.businessId]
    );
    const expectedLineTotal = lines.reduce((s, l) => s + (typeof l[totalIdx] === 'number' ? (l[totalIdx] as number) : 0), 0);
    const liOk = Number(li?.n ?? 0) === lines.length && Number(li?.line_total_paise ?? 0) === expectedLineTotal;
    if (!liOk) problems.push('count/total mismatch in bill_items');
    tables.push({
      table: BILL_ITEMS_TABLE,
      expectedRows: lines.length,
      actualRows: Number(li?.n ?? 0),
      sums: { line_total_paise: { expected: expectedLineTotal, actual: Number(li?.line_total_paise ?? 0) } },
      ok: liOk
    });

    return { ok: problems.length === 0, problems, docs: docsReport, tables };
  }

  // ---------- loading for reads (Phase 2c) ----------

  /**
   * Rebuilds every stored key from SQLite. Each value is checked against the
   * hash saved with it; a mismatch throws, so a damaged copy is never used.
   */
  async loadAllDocs(): Promise<{ values: Map<string, string>; lsStale: Set<string> }> {
    const docs = await this.db.query<{ key: string; mode: string; hash: string; raw_value: string | null; raw_len: number | null; ls_copy: string | null }>(
      `SELECT key, mode, hash, CASE WHEN length(raw_value) > ${CHUNK_CHARS} THEN NULL ELSE raw_value END AS raw_value, length(raw_value) AS raw_len, ls_copy FROM docs WHERE business_id = ?`,
      [this.businessId]
    );
    const out = new Map<string, string>();
    const lsStale = new Set(docs.filter((d) => d.ls_copy === 'stale').map((d) => d.key));
    for (const d of docs) {
      let value: string;
      if (d.mode === 'raw') {
        const len = Number(d.raw_len ?? 0);
        value = len > CHUNK_CHARS
          ? await this.readChunked('raw_value', 'docs WHERE business_id = ? AND key = ?', [this.businessId, d.key], len)
          : d.raw_value ?? '';
      } else {
        const spec = SPEC_BY_KEY.get(d.key);
        if (!spec) throw new Error(`no table for ${d.key}`);
        value = JSON.stringify(rebuildDoc(spec, await this.readSpecRows(spec)));
      }
      if (hashText(value) !== d.hash) throw new Error(`hash mismatch loading ${d.key}`);
      out.set(d.key, value);
    }
    return { values: out, lsStale };
  }

  // ---------- later launches ----------

  /**
   * Brings SQLite up to date with writes it may have missed (e.g. the app was
   * killed before a mirror write finished). localStorage is written first, so
   * its value wins — EXCEPT for keys marked ls_copy = 'stale' (their
   * localStorage copy did not fit and is older); for those SQLite wins.
   * Builds the in-memory diff state for the keys it checked.
   */
  async checkAndRepair(): Promise<{ repaired: string[]; removed: string[]; sqliteWins: string[] }> {
    const stored = await this.db.query<{ key: string; mode: string; hash: string; ls_copy: string | null }>(
      'SELECT key, mode, hash, ls_copy FROM docs WHERE business_id = ?',
      [this.businessId]
    );
    const storedByKey = new Map(stored.map((d) => [d.key, d]));
    const b = new Batches();
    const repaired: string[] = [];
    const removed: string[] = [];
    const sqliteWins = stored.filter((d) => d.ls_copy === 'stale').map((d) => d.key);
    const snaps: DocSnapshot[] = [];
    const keys = this.businessKeys();
    for (const key of keys) {
      if (sqliteWins.includes(key)) continue;
      const snap = snapshotDoc(key, this.source.getItem(key));
      const st = storedByKey.get(key);
      if (!st || st.hash !== snap.hash || st.mode !== snap.mode) {
        this.fullRewrite(b, snap);
        repaired.push(key);
      }
      snaps.push(snap);
    }
    for (const d of stored) {
      if (!keys.includes(d.key) && !sqliteWins.includes(d.key)) {
        this.fullRewrite(b, { key: d.key, present: false, mode: 'raw', text: '', hash: '' });
        removed.push(d.key);
      }
    }
    if (b.list.length) await this.db.execute(b.list);
    this.state.clear();
    for (const snap of snaps) this.setState(snap);
    return { repaired, removed, sqliteWins };
  }

  /**
   * Sets the diff state to exactly what SQLite holds (`values` as loaded by
   * loadAllDocs). Queued writes are then diffed against it.
   */
  setStateFromLoaded(values: Map<string, string>): void {
    this.state.clear();
    for (const [key, value] of values) this.setState(snapshotDoc(key, value));
  }

  // ---------- live mirroring ----------

  /** Called for every storage write. Writes are queued until start(). */
  notifyWrite(key: string): void {
    if (this.disabled || !isBusinessKey(key)) return;
    this.pending.add(key);
    if (this.started) this.kick();
  }

  start(): void {
    this.started = true;
    this.kick();
  }

  /** Waits until all queued writes are in SQLite (used by tests and before reports). */
  async flush(): Promise<void> {
    while (this.draining) await this.draining;
  }

  /** Stops applying queued writes (they keep queuing) until resume(). */
  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    if (this.started) this.kick();
  }

  private kick(): void {
    // While a retry is scheduled, new writes wait for it (they stay queued).
    if (this.draining || this.disabled || this.paused || this.retryTimer) return;
    this.draining = this.drain().finally(() => {
      this.draining = null;
      if (this.pending.size && !this.disabled && !this.paused && !this.retryTimer) this.kick();
    });
  }

  /** Stops retry timers (app shutting down / tests). Queued writes stay queued. */
  stop(): void {
    this.disabled = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  /** Number of writes waiting to reach SQLite. */
  get pendingCount(): number {
    return this.pending.size;
  }

  private scheduleRetry(): void {
    if (this.retryTimer || this.disabled) return;
    const delay = RETRY_DELAYS_MS[Math.min(this.writeFailures - 1, RETRY_DELAYS_MS.length - 1)];
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.kick();
    }, delay);
    (this.retryTimer as { unref?: () => void }).unref?.();
  }

  private async drain(): Promise<void> {
    while (this.pending.size && !this.disabled && !this.paused) {
      const keys = [...this.pending];
      this.pending.clear();
      const b = new Batches();
      const snaps = keys.map((key) => snapshotDoc(key, this.source.getItem(key)));
      for (const snap of snaps) this.diffWrite(b, this.state.get(snap.key), snap);
      if (b.list.length === 0) continue;
      try {
        await this.db.execute(b.list);
        for (const snap of snaps) this.setState(snap);
        this.writeFailures = 0;
      } catch (e) {
        // Nothing was saved (one transaction). Keep the keys queued and retry
        // with a full rewrite, because SQLite is the main store.
        for (const snap of snaps) {
          this.state.delete(snap.key);
          this.pending.add(snap.key);
        }
        this.writeFailures++;
        this.log.error(`[sqlite] write failed (attempt ${this.writeFailures}); will retry`, e);
        this.scheduleRetry();
        return;
      }
    }
  }
}
