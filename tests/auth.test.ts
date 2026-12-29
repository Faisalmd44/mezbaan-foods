// Phase 3: PIN hashing, lockout, permissions, sign-in flows, audit log, PIN-free backups.
import { storage, resetEnv } from './support/browserEnv';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setStorageAdapter, browserStorageAdapter } from '../src/data/persistence';
import { KEYS } from '../src/data/keys';
import { hashPin, verifyPin, isValidPinFormat } from '../src/auth/pinHash';
import {
  migratePlainPins, checkStaffPin, setStaffPin, getCredential, needsAdminSetup, checkNewPin, MAX_PIN_ATTEMPTS, LOCK_MS
} from '../src/auth/credentials';
import { can, canOpenScreen, firstAllowedScreen, ROLE_PERMISSIONS } from '../src/auth/permissions';
import { AuthController } from '../src/auth/authController';
import { resetSession, getSessionActor } from '../src/auth/session';
import { loadAuditLog, resetAuditThrottle } from '../src/audit/audit';
import {
  getStaffList, saveStaffList, exportAppDataJSON, restoreAppDataJSON, createBillTransaction, deleteBillRecord, saveGstRate
} from '../src/data/storage';
import { addCustomerKhataTx, deleteCustomerKhataTx, loadCustomerKhata } from '../src/utils/customerKhata';
import { saveSalaryPayments } from '../src/data/payroll';
import { savePurchaseLedger } from '../src/utils/dailyPurchase';
import type { Staff } from '../src/types';
import { buildCompactBackupJSON } from '../src/utils/sheetBackupPayload';

const ADMIN: Staff = { id: 1, name: 'Admin', pin: '1234', role: 'ADMIN', isActive: true };
const CASHIER: Staff = { id: 2, name: 'Cashier 1', pin: '0000', role: 'CASHIER', isActive: true };
const COOK: Staff = { id: 3, name: 'Imran', pin: '4821', role: 'FOOD_MAKER', isActive: true };

beforeEach(() => {
  resetEnv();
  setStorageAdapter(browserStorageAdapter);
  resetSession();
  resetAuditThrottle();
});

async function seedStaff(list: Staff[] = [ADMIN, CASHIER, COOK]) {
  saveStaffList(list.map((s) => ({ ...s })));
  await migratePlainPins();
  return getStaffList();
}

function controller(staff: Staff[], clock = { t: 1_000_000 }) {
  const c = new AuthController();
  c.now = () => clock.t;
  c.start(staff, staff[0].id);
  return c;
}

const actions = () => loadAuditLog().map((e) => e.action);

// ---------- hashing ----------

test('PIN hashes are salted PBKDF2 and verify correctly', async () => {
  const a = await hashPin('4821');
  const b = await hashPin('4821');
  assert.match(a, /^pbkdf2-sha256\$100000\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  assert.notEqual(a, b, 'different salt each time');
  assert.equal(await verifyPin('4821', a), true);
  assert.equal(await verifyPin('4822', a), false);
  assert.equal(await verifyPin('4821', 'garbage'), false);
  assert.ok(!a.includes('4821'));
});

test('PIN format: 4 to 6 digits only', () => {
  for (const ok of ['1234', '00000', '987654']) assert.equal(isValidPinFormat(ok), true, ok);
  for (const bad of ['123', '1234567', '12a4', '', ' 1234']) assert.equal(isValidPinFormat(bad), false, bad);
  assert.equal(checkNewPin('0000', '0000'), 'default');
  assert.equal(checkNewPin('4821', '4812'), 'mismatch');
  assert.equal(checkNewPin('48', '48'), 'format');
  assert.equal(checkNewPin('4821', '4821'), null);
});

// ---------- conversion of plain PINs ----------

test('plain-text PINs are converted to hashes and removed from staff records', async () => {
  const staff = await seedStaff();
  for (const s of staff) assert.equal('pin' in s, false, `${s.name} has no plain PIN`);
  assert.ok(!storage.getItem(KEYS.STAFF)!.includes('"pin"'));
  assert.ok(!storage.getItem(KEYS.STAFF_CREDENTIALS)!.includes('1234'));
  assert.equal(getCredential(1)!.mustChange, true, 'default 1234 must change');
  assert.equal(getCredential(2)!.mustChange, true, 'default 0000 must change');
  assert.equal(getCredential(3)!.mustChange, false, 'own PIN kept');
  assert.deepEqual(await checkStaffPin(staff[2], '4821'), { ok: true, mustChange: false });
  assert.deepEqual((await migratePlainPins()), { converted: 0, stripped: 0 }, 'runs once');
});

test('restoring an old backup with plain PINs: existing credentials kept, PINs stripped', async () => {
  await seedStaff();
  await setStaffPin(1, '7391', false);
  saveStaffList([{ ...ADMIN, pin: '1234' }, { id: 9, name: 'New Guy', pin: '5555', role: 'WORKER', isActive: true }]);
  const r = await migratePlainPins();
  assert.deepEqual(r, { converted: 1, stripped: 2 });
  assert.equal((await checkStaffPin(getStaffList()[0], '7391')).ok, true, 'Admin keeps the PIN set on this phone');
  assert.equal((await checkStaffPin(getStaffList()[1], '5555')).ok, true);
  assert.ok(!storage.getItem(KEYS.STAFF)!.includes('"pin"'));
});

// ---------- lockout ----------

test('5 wrong PINs lock for 5 minutes; the right PIN is refused while locked; then works', async () => {
  const [, , cook] = await seedStaff();
  const t0 = 10_000_000;
  for (let i = 1; i < MAX_PIN_ATTEMPTS; i++) {
    const r = await checkStaffPin(cook, '0000', t0);
    assert.deepEqual(r, { ok: false, reason: 'wrong-pin', attemptsLeft: MAX_PIN_ATTEMPTS - i });
  }
  const locked = await checkStaffPin(cook, '0000', t0);
  assert.deepEqual(locked, { ok: false, reason: 'locked', lockedUntil: t0 + LOCK_MS });
  assert.equal((await checkStaffPin(cook, '4821', t0 + LOCK_MS - 1)).ok, false, 'still locked');
  assert.equal((await checkStaffPin(cook, '4821', t0 + LOCK_MS + 1)).ok, true);
  assert.ok(actions().includes('auth.locked'));
});

// ---------- permissions ----------

test('permission matrix matches the approved roles', () => {
  const admin = { role: 'ADMIN' as const, isActive: true };
  const cashier = { role: 'CASHIER' as const, isActive: true };
  const worker = { role: 'WORKER' as const, isActive: true };
  assert.equal(ROLE_PERMISSIONS.ADMIN.length, 25);
  for (const p of ['billing', 'sales.view', 'khata.customer', 'purchase'] as const) assert.equal(can(cashier, p), true, p);
  for (const p of ['reports.profit', 'settings', 'data.restore', 'staff.manage', 'salary.manage', 'khata.delete', 'menu.manage'] as const) {
    assert.equal(can(cashier, p), false, p);
  }
  assert.deepEqual([...ROLE_PERMISSIONS.WORKER], ['attendance.own']);
  assert.equal(can({ role: 'ADMIN', isActive: false }, 'billing'), false, 'inactive staff can do nothing');
  assert.deepEqual(['POS', 'SALES', 'MENU', 'STAFF', 'SETTINGS'].filter((s) => canOpenScreen(cashier, s as any)), ['POS', 'SALES', 'STAFF']);
  assert.deepEqual(['POS', 'SALES', 'MENU', 'STAFF', 'SETTINGS'].filter((s) => canOpenScreen(worker, s as any)), ['STAFF']);
  assert.equal(firstAllowedScreen(worker), 'STAFF');
  assert.equal(firstAllowedScreen(admin), 'HOME');
  assert.equal(firstAllowedScreen(cashier), 'HOME');
  assert.ok(canOpenScreen(cashier, 'HOME'));
  assert.ok(!canOpenScreen(worker, 'HOME'));
});

// ---------- sign-in flows ----------

test('app open: sign in with a default PIN forces choosing a new one', async () => {
  const staff = await seedStaff();
  const c = controller(staff);
  assert.equal(c.getState().actor, null);
  assert.equal(c.getState().lock?.step.kind, 'pick');

  await c.submitLogin('1234');
  assert.deepEqual(c.getState().lock?.step, { kind: 'change', staffId: 1 });
  assert.equal(c.getState().actor, null, 'not signed in until the PIN is changed');

  await c.submitNewPin('1234', '1234');
  assert.match(c.getState().lock!.error!, /other than 0000 or 1234/);
  await c.submitNewPin('7391', '7391');
  assert.equal(c.getState().actor?.id, 1);
  assert.equal(c.getState().lock, null);
  assert.equal(getSessionActor()?.id, 1);
  assert.equal(getCredential(1)!.mustChange, false);
  assert.ok(actions().includes('auth.pin.changed') && actions().includes('auth.login'));
});

test('wrong PIN shows tries left; lock message after 5', async () => {
  const staff = await seedStaff();
  const c = controller(staff);
  c.selectStaff(3);
  await c.submitLogin('1111');
  assert.equal(c.getState().lock!.error, 'Wrong PIN. 4 tries left before a 5-minute lock.');
  for (let i = 0; i < 4; i++) await c.submitLogin('1111');
  assert.equal(c.getState().lock!.error, 'Too many wrong PINs. Try again in 5 minutes.');
});

test('switching staff needs the other person\'s PIN; cancel keeps the current user', async () => {
  const staff = await seedStaff();
  await setStaffPin(1, '7391', false);
  const c = controller(staff);
  await c.submitLogin('7391');
  const p = c.openSwitch(staff[2]);
  assert.equal(c.getState().lock?.mode, 'switch');
  c.cancelSwitch();
  assert.equal(await p, false);
  assert.equal(c.getState().actor?.id, 1);

  const p2 = c.openSwitch(staff[2]);
  await c.submitLogin('4821');
  assert.equal(await p2, true);
  assert.equal(c.getState().actor?.id, 3);
  assert.ok(actions().includes('auth.switch'));
});

test('sensitive action: own PIN for Admin (then 2-minute grace); Admin approval for a cashier', async () => {
  const staff = await seedStaff();
  await setStaffPin(1, '7391', false);
  await setStaffPin(2, '5050', false);
  const clock = { t: 1_000_000 };
  const c = controller(staff, clock);
  await c.submitLogin('7391'); // Admin signed in (PIN just entered → grace)

  clock.t += 3 * 60_000; // grace over
  const ask = c.requirePermission('data.restore');
  assert.equal(c.getState().prompt?.approvers.map((a) => a.id).join(), '1');
  await c.submitPrompt('7391');
  assert.equal(await ask, true);
  assert.equal(await c.requirePermission('data.restore'), true, 'no second prompt within 2 minutes');
  assert.equal(await c.requirePermission('billing'), true, 'non-sensitive: no PIN');

  // Cashier needs an Admin for deleting khata.
  const sw = c.openSwitch(staff[1]);
  await c.submitLogin('5050');
  await sw;
  clock.t += 3 * 60_000;
  const del = c.requirePermission('khata.delete');
  assert.equal(c.getState().prompt?.approvers[0].id, 1, 'Admin is asked');
  await c.submitPrompt('0000');
  assert.match(c.getState().prompt!.error!, /Wrong PIN/);
  c.cancelPrompt();
  assert.equal(await del, false);

  const del2 = c.requirePermission('khata.delete');
  await c.submitPrompt('7391');
  assert.equal(await del2, true);
  assert.ok(actions().includes('auth.approval'));
});

test('Forgot PIN: an Admin sets a temporary PIN that the person must change', async () => {
  const staff = await seedStaff();
  await setStaffPin(1, '7391', false);
  const c = controller(staff);
  c.selectStaff(3);
  c.startAdminReset();
  await c.submitAdminReset(1, '0000', '2468');
  assert.match(c.getState().lock!.error!, /Wrong PIN/);
  await c.submitAdminReset(1, '7391', '2468');
  assert.equal(c.getState().lock?.step.kind, 'pick');
  await c.submitLogin('2468');
  assert.equal(c.getState().lock?.step.kind, 'change', 'temporary PIN must be changed');
  assert.ok(actions().includes('auth.pin.reset'));
});

test('no Admin PIN on the phone (e.g. after restore): first screen sets the Admin PIN', async () => {
  saveStaffList([{ id: 1, name: 'Admin', role: 'ADMIN', isActive: true }]);
  const staff = getStaffList();
  assert.equal(needsAdminSetup(staff), true);
  const c = controller(staff);
  assert.deepEqual(c.getState().lock?.step, { kind: 'admin-setup', staffId: 1 });
  await c.submitNewPin('7391', '7391');
  assert.equal(c.getState().actor?.id, 1);
  assert.ok(actions().includes('auth.admin.setup'));
});

test('a removed or deactivated user is signed out', async () => {
  const staff = await seedStaff();
  await setStaffPin(3, '4821', false);
  const c = controller(staff);
  c.selectStaff(3);
  await c.submitLogin('4821');
  assert.equal(c.getState().actor?.id, 3);
  c.setStaff(staff.map((s) => (s.id === 3 ? { ...s, isActive: false } : s)));
  assert.equal(c.getState().actor, null);
  assert.equal(c.getState().lock?.mode, 'login');
});

// ---------- audit log ----------

test('audit log records money changes, deletions, settings and restores with the signed-in person', async () => {
  const staff = await seedStaff();
  await setStaffPin(2, '5050', false);
  const c = controller(staff);
  c.selectStaff(2);
  await c.submitLogin('5050');

  createBillTransaction(340, 5, 17, 0, 357, 'CASH', 400, 43, 'Cashier 1', [
    { itemId: 1, name: 'Zinger', unitPrice: 120, quantity: 2, isVeg: false, lineTotal: 240 },
    { itemId: 2, name: 'Paneer', unitPrice: 100, quantity: 1, isVeg: true, lineTotal: 100 }
  ]);
  const tx = addCustomerKhataTx('Rahman', 'UDHAAR', 850, 'burgers');
  deleteCustomerKhataTx(tx.id);
  saveSalaryPayments([{ id: 's1', staffId: 3, month: '2026-11', netPaid: 9000, paidDate: '2026-12-01' }]);
  saveSalaryPayments([]);
  saveGstRate(12);
  savePurchaseLedger({ '2026-12-01': { p_onion: { itemId: 'p_onion', qty: 1, rate: 60 } } });
  savePurchaseLedger({ '2026-12-01': { p_onion: { itemId: 'p_onion', qty: 12, rate: 60 } } }); // throttled
  const billNo = JSON.parse(storage.getItem(KEYS.BILLS)!)[0].bill.billNumber;
  deleteBillRecord(billNo);

  const log = loadAuditLog();
  const byAction = (a: string) => log.filter((e) => e.action === a);
  assert.deepEqual(byAction('bill.create').map((e) => [e.target, e.amount, e.actorName]), [[billNo, 357, 'Cashier 1']]);
  assert.deepEqual(byAction('bill.delete').map((e) => [e.target, e.amount]), [[billNo, 357]]);
  assert.equal(byAction('khata.customer.udhaar')[0].amount, 850);
  assert.equal(byAction('khata.customer.delete')[0].target, 'Rahman');
  assert.equal(byAction('salary.paid')[0].amount, 9000);
  assert.equal(byAction('salary.undo').length, 1);
  assert.deepEqual(byAction('settings.change')[0].details, { from: 5, to: 12 });
  assert.equal(byAction('purchase.edit').length, 1, 'keystroke saves are throttled');
  assert.deepEqual(log.map((e) => e.seq), log.map((_, i) => i + 1), 'sequence has no gaps');
});

test('restore never overwrites the audit log, and records itself', async () => {
  await seedStaff();
  addCustomerKhataTx('Rahman', 'UDHAAR', 850, '');
  const backup = JSON.parse(exportAppDataJSON());
  backup.auditLog = [{ seq: 1, ts: 0, actorId: null, actorName: 'forged', action: 'nothing.happened' }];
  const before = loadAuditLog().length;
  assert.equal(restoreAppDataJSON(JSON.stringify(backup)).ok, true);
  const log = loadAuditLog();
  assert.equal(log.length, before + 1);
  assert.equal(log[log.length - 1].action, 'data.restore');
  assert.ok(!log.some((e) => e.actorName === 'forged'));
});

// ---------- backups contain no PINs ----------

test('file backup and Google Sheet backup contain no PINs or PIN hashes', async () => {
  saveStaffList([ADMIN, CASHIER, COOK]); // plain PINs still present (before conversion)
  const file = exportAppDataJSON();
  assert.ok(!/"pin"/.test(file), 'no plain PIN field');
  assert.ok(Array.isArray(JSON.parse(file).auditLog), 'file backup includes the audit log');
  await migratePlainPins();
  const afterFile = exportAppDataJSON();
  assert.ok(!afterFile.includes('pbkdf2'), 'no PIN hashes');
  assert.ok(!afterFile.includes(KEYS.STAFF_CREDENTIALS));

  const sheet = buildCompactBackupJSON();
  assert.ok(!/"pin"/.test(sheet) && !sheet.includes('pbkdf2'), 'Sheet copy has no PINs');
  assert.equal(JSON.parse(sheet).auditLog, undefined, 'Sheet copy has no audit log');
  assert.equal(JSON.parse(sheet).staff.length, 3);
});

test('restore does not touch PIN credentials', async () => {
  await seedStaff();
  await setStaffPin(1, '7391', false);
  const creds = storage.getItem(KEYS.STAFF_CREDENTIALS);
  assert.equal(restoreAppDataJSON(exportAppDataJSON()).ok, true);
  assert.equal(storage.getItem(KEYS.STAFF_CREDENTIALS), creds);
  assert.equal(loadCustomerKhata().length, 0);
});
