// Phase 2d: SQLite is the main store; localStorage keeps a copy while it fits.
import { storage, resetEnv } from './support/browserEnv';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { NodeSqliteDriver } from './support/nodeSqliteDriver';
import { populateDevice, deps, verifyNow, mirrorOf, quiet } from './support/sqliteFixtures';
import { onStorageWrite, setStorageAdapter, browserStorageAdapter } from '../src/data/persistence';
import { KEYS } from '../src/data/keys';
import { runSqliteBoot } from '../src/data/sqlite/importFlow';
import { runReadSwitch, canStartOnLocalStorage, type ReadSwitchDeps } from '../src/data/sqlite/readSwitch';
import type { SqliteMirror } from '../src/data/sqlite/mirror';
import { createBillTransaction, getBills, exportAppDataJSON, restoreAppDataJSON } from '../src/data/storage';
import { setDarkMode } from '../src/data/devicePrefs';
import { schemaBatches, SCHEMA_VERSION } from '../src/data/sqlite/schema';

beforeEach(() => {
  resetEnv();
  setStorageAdapter(browserStorageAdapter);
});

const line = { itemId: 1, name: 'Zinger', unitPrice: 100, quantity: 1, isVeg: false, lineTotal: 100 };

function switchDeps(mirror: SqliteMirror): ReadSwitchDeps {
  return {
    mirror,
    backing: browserStorageAdapter,
    setAdapter: (a) => setStorageAdapter(a),
    subscribe: (l) => onStorageWrite((k) => l(k)),
    log: quiet
  };
}

/** One app launch: plain localStorage first, then SQLite start + switch (as boot.ts does). */
async function launch(driver: NodeSqliteDriver) {
  setStorageAdapter(browserStorageAdapter);
  const status = await runSqliteBoot(deps(driver).d);
  const mirror = mirrorOf(status);
  const report = await runReadSwitch(switchDeps(mirror));
  assert.equal(report.ok, true, JSON.stringify(report));
  return { mirror, report, status };
}

async function lsCopyFlag(driver: NodeSqliteDriver, key: string): Promise<string | undefined> {
  const [r] = await driver.query<{ ls_copy: string }>('SELECT ls_copy FROM docs WHERE key = ?', [key]);
  return r?.ls_copy;
}

const lsBills = () => (storage.getItem(KEYS.BILLS) === null ? null : JSON.parse(storage.getItem(KEYS.BILLS)!).length);

test('bills no longer fit in localStorage: the sale still saves; SQLite has it; old copy is marked stale', async () => {
  populateDevice();
  const driver = new NodeSqliteDriver();
  const { mirror } = await launch(driver);
  const before = getBills().length;

  storage.failOnKey = KEYS.BILLS;
  assert.doesNotThrow(() => createBillTransaction(100, 0, 0, 0, 100, 'CASH', 100, 0, 'Admin', [line]));
  assert.equal(getBills().length, before + 1, 'app sees the new bill');
  assert.equal(lsBills(), 4, 'localStorage still has the old raw list');
  assert.deepEqual(JSON.parse(storage.getItem(KEYS.LS_STALE_MARKER)!), [KEYS.BILLS]);

  const v = await verifyNow(mirror);
  assert.equal(v.ok, true, v.problems.join('; '));
  const [n] = await driver.query<{ n: number }>('SELECT COUNT(*) AS n FROM bills');
  assert.equal(Number(n.n), before + 1);
  assert.equal(await lsCopyFlag(driver, KEYS.BILLS), 'stale');
  mirror.stop();
});

test('next launch: a stale key comes from SQLite, never from the older localStorage copy', async () => {
  populateDevice();
  const driver = new NodeSqliteDriver();
  const first = await launch(driver);
  storage.failOnKey = KEYS.BILLS;
  createBillTransaction(100, 0, 0, 0, 100, 'CASH', 100, 0, 'Admin', [line]);
  const expected = getBills().map((b) => b.bill.billNumber);
  await first.mirror.flush();
  first.mirror.stop(); // app closed

  const second = await launch(driver);
  assert.ok((second.status as any).repaired.indexOf(KEYS.BILLS) === -1, 'old copy did not overwrite SQLite');
  assert.deepEqual(getBills().map((b) => b.bill.billNumber), expected);
  assert.deepEqual(second.report.lsStale, [KEYS.BILLS]);
  second.mirror.stop();
});

test('when space frees up, the copy is refreshed and the stale mark cleared', async () => {
  populateDevice();
  const driver = new NodeSqliteDriver();
  const first = await launch(driver);
  storage.failOnKey = KEYS.BILLS;
  createBillTransaction(100, 0, 0, 0, 100, 'CASH', 100, 0, 'Admin', [line]);
  await first.mirror.flush();
  first.mirror.stop();

  storage.failOnKey = null; // e.g. other data was cleaned up
  const second = await launch(driver);
  assert.deepEqual(second.report.lsStale, []);
  assert.equal(lsBills(), getBills().length);
  assert.equal(storage.getItem(KEYS.LS_STALE_MARKER), null);
  await second.mirror.flush();
  assert.equal(await lsCopyFlag(driver, KEYS.BILLS), 'current');
  second.mirror.stop();
});

test('no room even for the marker: the old copy is removed so it can never be read as current', async () => {
  populateDevice();
  const driver = new NodeSqliteDriver();
  const { mirror } = await launch(driver);
  storage.quotaChars = storage.usedChars(); // completely full

  createBillTransaction(100, 0, 0, 0, 100, 'CASH', 100, 0, 'Admin', [line]);
  assert.equal(storage.getItem(KEYS.BILLS), null, 'stale copy dropped to make room');
  // The day's bill counter may not fit either; both are listed.
  assert.ok(JSON.parse(storage.getItem(KEYS.LS_STALE_MARKER)!).includes(KEYS.BILLS));
  assert.equal(canStartOnLocalStorage(storage.getItem(KEYS.LS_STALE_MARKER)), false);
  assert.equal(getBills().length, 4);
  await mirror.flush();
  assert.equal((await verifyNow(mirror)).ok, true);
  mirror.stop();
});

test('restore while localStorage is full succeeds; SQLite holds everything', async () => {
  populateDevice();
  const backup = exportAppDataJSON();
  const driver = new NodeSqliteDriver();
  const { mirror } = await launch(driver);
  storage.setItem(KEYS.BILLS, '[]'); // behind the app's back; ignored (reads come from SQLite)
  storage.failOnKey = KEYS.BILLS;
  const r = restoreAppDataJSON(backup);
  assert.equal(r.ok, true, r.error);
  assert.equal(getBills().length, 3);
  await mirror.flush();
  assert.equal((await verifyNow(mirror)).ok, true);
  mirror.stop();
});

test('device preferences behave as before (still throw when storage is full)', async () => {
  populateDevice();
  const driver = new NodeSqliteDriver();
  const { mirror } = await launch(driver);
  storage.failOnKey = KEYS.DARK_MODE;
  assert.throws(() => setDarkMode(true));
  mirror.stop();
});

test('starting without SQLite is allowed only when localStorage is fully up to date', () => {
  assert.equal(canStartOnLocalStorage(null), true);
  assert.equal(canStartOnLocalStorage('[]'), true);
  assert.equal(canStartOnLocalStorage(JSON.stringify([KEYS.BILLS])), false);
  assert.equal(canStartOnLocalStorage('{broken'), false);
  assert.equal(canStartOnLocalStorage(null, [KEYS.BILLS]), false);
});

test('a v1 database (Phase 2b/2c) is upgraded: ls_copy added as current, nothing else changes', async () => {
  const driver = new NodeSqliteDriver();
  await driver.open();
  // v1 docs table exactly as Phase 2b created it.
  await driver.execute([
    { sql: "CREATE TABLE docs (business_id TEXT NOT NULL DEFAULT 'mezbaan', key TEXT NOT NULL, mode TEXT NOT NULL, raw_value TEXT, hash TEXT NOT NULL, updated_at INTEGER, PRIMARY KEY (business_id, key))" },
    { sql: 'INSERT INTO docs (business_id, key, mode, raw_value, hash, updated_at) VALUES (?, ?, ?, ?, ?, ?)', rows: [['mezbaan', 'mezban_gst_rate', 'raw', '5', 'h:1', 1]] },
    { sql: 'CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)' },
    { sql: "INSERT INTO meta VALUES ('schema_version', '1'), ('import_status', 'verified')" }
  ]);
  const { SqliteMirror } = await import('../src/data/sqlite/mirror');
  const m = new SqliteMirror(driver, { getItem: () => null, keys: () => [] }, undefined, quiet);
  await m.migrate();
  await m.migrate(); // safe to run twice
  const [row] = await driver.query<any>('SELECT key, raw_value, hash, ls_copy FROM docs');
  assert.deepEqual({ ...row }, { key: 'mezban_gst_rate', raw_value: '5', hash: 'h:1', ls_copy: 'current' });
  assert.equal(await m.getMeta('schema_version'), String(SCHEMA_VERSION));
  assert.equal(await m.getMeta('import_status'), 'verified');
  assert.ok(schemaBatches().length > 0);
});
