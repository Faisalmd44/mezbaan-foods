// Test driver: the same SqlDriver contract as SqlitePlugin.java, on node:sqlite.
// Mirrors the plugin's behavior: one transaction per execute(), text params for query().
import { DatabaseSync } from 'node:sqlite';
import type { SqlBatch, SqlDriver, SqlValue } from '../../src/data/sqlite/driver';

export class NodeSqliteDriver implements SqlDriver {
  db: DatabaseSync | null = null;
  executeCalls = 0;
  /** When set, execute() throws after running this many statements (tests rollback). */
  failAfterStatements: number | null = null;
  /** When true, every execute() rejects (simulates a broken plugin). */
  alwaysFail = false;

  constructor(private readonly path = ':memory:') {}

  async open(): Promise<void> {
    if (!this.db) this.db = new DatabaseSync(this.path);
  }

  async execute(batches: SqlBatch[]): Promise<void> {
    const db = this.need();
    this.executeCalls++;
    if (this.alwaysFail) throw new Error('simulated plugin failure');
    let count = 0;
    db.exec('BEGIN');
    try {
      for (const b of batches) {
        const st = db.prepare(b.sql);
        for (const params of b.rows ?? [[]]) {
          if (this.failAfterStatements !== null && count >= this.failAfterStatements) {
            throw new Error('simulated failure mid-transaction');
          }
          st.run(...(params as SqlValue[]));
          count++;
        }
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  async query<T>(sql: string, params: string[] = []): Promise<T[]> {
    return this.need().prepare(sql).all(...params) as unknown as T[];
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }

  private need(): DatabaseSync {
    if (!this.db) throw new Error('Database is not open');
    return this.db;
  }
}
