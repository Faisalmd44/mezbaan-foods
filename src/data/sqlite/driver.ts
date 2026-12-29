// SQL driver interface. On Android it talks to our own SqlitePlugin.java
// (Android's built-in SQLite, no extra libraries). Tests use node:sqlite.
// Another backend (e.g. an encrypted one) can be added behind this interface.
import { Capacitor, registerPlugin } from '@capacitor/core';

export type SqlValue = string | number | null;

/** One SQL statement, run once (no rows) or once per parameter row. */
export interface SqlBatch {
  sql: string;
  rows?: SqlValue[][];
}

export interface SqlDriver {
  open(name: string): Promise<void>;
  /** Runs all batches in ONE transaction. Any error rolls back everything and rejects. */
  execute(batches: SqlBatch[]): Promise<void>;
  /** SELECT. Parameters are passed as text (fine for our key/text comparisons). */
  query<T = Record<string, SqlValue>>(sql: string, params?: string[]): Promise<T[]>;
}

interface MezbaanSqlitePlugin {
  open(opts: { name: string }): Promise<void>;
  execute(opts: { batches: SqlBatch[] }): Promise<{ statements: number }>;
  query(opts: { sql: string; params: string[] }): Promise<{ rows: Record<string, SqlValue>[] }>;
}

const NativeSqlite = registerPlugin<MezbaanSqlitePlugin>('MezbaanSqlite');

export function isNativeSqliteAvailable(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('MezbaanSqlite');
  } catch {
    return false;
  }
}

export function createNativeSqliteDriver(): SqlDriver {
  return {
    async open(name) {
      await NativeSqlite.open({ name });
    },
    async execute(batches) {
      if (batches.length === 0) return;
      await NativeSqlite.execute({ batches });
    },
    async query<T>(sql: string, params: string[] = []) {
      const res = await NativeSqlite.query({ sql, params });
      return (res.rows || []) as unknown as T[];
    }
  };
}
