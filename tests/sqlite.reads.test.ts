// Phase 2c: reads come from SQLite (loaded into memory); localStorage still written first.
import { storage, resetEnv } from './support/browserEnv';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { NodeSqliteDriver } from './support/nodeSqliteDriver';
import { populateDevice, deps, verifyNow, mirrorOf, quiet, count } from './support/sqliteFixtures';
import { kv, onStorageWrite, setStorageAdapter, browserStorageAdapter, type StorageAdapter } from '../src/data/persistence';
import { KEYS } from '../src/data/keys';
import { runSqliteBoot } from '../src/data/sqlite/importFlow';
import { runReadSwitch, SqliteBackedAdapter, type ReadSwitchDeps } from '../src/data/sqlite/readSwitch';
import type { SqliteMirror } from '../src/data/sqlite/mirror';
import { createBillTransaction, getBills, importAppDataJSON, exportAppDataJSON } from '../src/data/storage';
import { addCustomerKhataTx, loadCustomerKhata } from '../src/utils/customerKhata';
import { getDarkMode, setDarkMode } from '../src/data/devicePrefs';

let current: StorageAdapter = browserStorageAdapter;

beforeEach(() => {
  resetEnv();
  setStorageAdapter(browserStorageAdapter);
  current = browserStorageAdapter;
});

function switchDeps(mirror: SqliteMirror, extra: Partial<ReadSwitchDeps> = {}) {
  const files: { name: string; content: string }[] = [];
  const d: ReadSwitchDeps = {
    mirror,
    backing: browserStorageAdapter,
    setAdapter: (a) => { setStorageAdapter(a); current = a; },
    subscribe: (l) => onStorageWrite((k) => l(k)),
    saveFile: async (name, content) => { files.push({ name, content }); return `Downloads/${name}`; },
    log: quiet,
    ...extra
  };
  return { d, files };
}

async function bootAndSwitch(driver = new NodeSqliteDriver()) {
  const mirror = mirrorOf(await runSqliteBoot(deps(driver).d));
  const sw = switchDeps(mirror);
  const report = await runReadSwitch(sw.d);
  return { driver, mirror, report, files: sw.files };
}

test('after the switch, every business key reads the same value as before, now from SQLite', async () => {
  populateDevice();
  const before = new Map(kv.keys().map((k) => [k, kv.getItem(k)]));
  const { report, files } = await bootAndSwitch();

  assert.equal(report.ok, true, JSON.stringify(report));
  assert.ok(current instanceof SqliteBackedAdapter);
  for (const [k, v] of before) {
    const now = kv.getItem(k);
    assert.equal(JSON.stringify(now === null ? null : (() => { try { return JSON.parse(now); } catch { return now; } })()),
      JSON.stringify(v === null ? null : (() => { try { return JSON.parse(v); } catch { return v; } })()), k);
  }
  assert.equal(getBills().length, 3);
  assert.equal(files.length, 1);
  assert.match(files[0].name, /^Mezbaan_SQLite_Read_Switch_Report_/);
  assert.equal(JSON.parse(files[0].content).ok, true);
});

test('reads really come from SQLite: changing localStorage behind the app does not change what it reads', async () => {
  populateDevice();
  await bootAndSwitch();
  const original = kv.getItem(KEYS.STAFF);
  storage.setItem(KEYS.STAFF, '[]'); // bypasses the app
  assert.equal(kv.getItem(KEYS.STAFF), original);
  // Device preferences are still read from localStorage.
  storage.setItem(KEYS.DARK_MODE, 'false');
  assert.equal(getDarkMode(), false);
});

test('writes after the switch go to localStorage, memory and SQLite', async () => {
  populateDevice();
  const { mirror } = await bootAndSwitch();
  createBillTransaction(100, 0, 0, 0, 100, 'UPI', null, null, 'Admin', [
    { itemId: 1, name: 'Zinger', unitPrice: 100, quantity: 1, isVeg: false, lineTotal: 100 }
  ]);
  addCustomerKhataTx('Zaid', 'UDHAAR', 120, '');
  kv.removeItem(KEYS.OVERHEAD_BY_MONTH);
  setDarkMode(true);

  assert.equal(getBills().length, 4);
  assert.equal(JSON.parse(storage.getItem(KEYS.BILLS)!).length, 4, 'localStorage safety copy updated');
  assert.equal(storage.getItem(KEYS.OVERHEAD_BY_MONTH), null);
  assert.equal(kv.getItem(KEYS.OVERHEAD_BY_MONTH), null);
  assert.equal(storage.getItem(KEYS.DARK_MODE), 'true');
  const v = await verifyNow(mirror);
  assert.equal(v.ok, true, v.problems.join('; '));
});

test('storage full: the write fails, nothing changes in memory, and restore still rolls back', async () => {
  populateDevice();
  await bootAndSwitch();
  const before = kv.getItem(KEYS.CUSTOMER_KHATA);
  storage.failOnKey = KEYS.CUSTOMER_KHATA;
  assert.throws(() => addCustomerKhataTx('Nope', 'UDHAAR', 1, ''));
  assert.equal(kv.getItem(KEYS.CUSTOMER_KHATA), before);

  const bills = kv.getItem(KEYS.BILLS);
  storage.failOnKey = KEYS.ATTENDANCE; // written last by restore
  assert.equal(importAppDataJSON(exportAppDataJSON().replace('"Rahman"', '"Changed"')), false);
  storage.failOnKey = null;
  assert.equal(kv.getItem(KEYS.CUSTOMER_KHATA), before);
  assert.equal(kv.getItem(KEYS.BILLS), bills);
});

test('a write while loading is kept (its newest value is used) and reaches SQLite afterwards', async () => {
  populateDevice();
  const driver = new NodeSqliteDriver();
  const mirror = mirrorOf(await runSqliteBoot(deps(driver).d));
  await mirror.flush();
  const realQuery = driver.query.bind(driver);
  let wrote = false;
  driver.query = async (sql: string, params?: string[]) => {
    if (!wrote && sql.includes('FROM docs')) {
      wrote = true;
      addCustomerKhataTx('While Loading', 'UDHAAR', 70, ''); // goes to localStorage; mirror is paused
    }
    return realQuery(sql, params);
  };
  const report = await runReadSwitch(switchDeps(mirror).d);
  assert.equal(report.ok, true, JSON.stringify(report));
  assert.deepEqual(report.updatedDuringLoad, [KEYS.CUSTOMER_KHATA]);
  assert.ok(loadCustomerKhata().some((t) => t.customerName === 'While Loading'));
  const v = await verifyNow(mirror);
  assert.equal(v.ok, true, v.problems.join('; '));
});

test('if SQLite differs from localStorage, reads stay on localStorage (reported once)', async () => {
  populateDevice();
  const driver = new NodeSqliteDriver();
  const mirror = mirrorOf(await runSqliteBoot(deps(driver).d));
  await mirror.flush();
  storage.setItem(KEYS.STAFF, '[]'); // changed behind the mirror's back: SQLite is now different

  const sw = switchDeps(mirror);
  const r1 = await runReadSwitch(sw.d);
  assert.equal(r1.ok, false);
  assert.deepEqual(r1.mismatches, [KEYS.STAFF]);
  assert.equal(current, browserStorageAdapter);
  assert.equal(kv.getItem(KEYS.STAFF), '[]', 'app keeps reading localStorage');
  const r2 = await runReadSwitch(sw.d);
  assert.equal(r2.ok, false);
  assert.equal(sw.files.length, 1, 'failure report file written only once');
});

test('a damaged SQLite copy (hash mismatch) is never used', async () => {
  populateDevice();
  const driver = new NodeSqliteDriver();
  const mirror = mirrorOf(await runSqliteBoot(deps(driver).d));
  await mirror.flush();
  await driver.execute([{ sql: "UPDATE customer_khata SET raw_json = '{\"id\":5,\"amount\":1}' WHERE row_key = '5'" }]);
  const r = await runReadSwitch(switchDeps(mirror).d);
  assert.equal(r.ok, false);
  assert.match(r.error!, /hash mismatch loading mezbaan_customer_khata_tx/);
  assert.equal(current, browserStorageAdapter);
});

test('next launch: repair first, then switch; report file only on the first success', async () => {
  populateDevice();
  const driver = new NodeSqliteDriver();
  const first = await bootAndSwitch(driver);
  assert.equal(first.files.length, 1);
  first.mirror.disabled = true; // app closed

  // Next launch starts on plain localStorage again, with a change SQLite never saw.
  setStorageAdapter(browserStorageAdapter);
  storage.setItem(KEYS.STAFF_KHATA, '[]');
  const second = await bootAndSwitch(driver);
  assert.equal(second.report.ok, true, JSON.stringify(second.report));
  assert.equal(kv.getItem(KEYS.STAFF_KHATA), '[]');
  assert.equal(second.files.length, 0);
  assert.equal(await count(driver, 'staff_khata'), 0);
});

test('fresh install (no data yet) switches cleanly', async () => {
  const { report } = await bootAndSwitch();
  assert.equal(report.ok, true, JSON.stringify(report));
  addCustomerKhataTx('First', 'UDHAAR', 10, '');
  assert.equal(loadCustomerKhata().length, 1);
});
