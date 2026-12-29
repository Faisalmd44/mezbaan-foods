// Login, staff switching and PIN approval for sensitive actions (Phase 3).
// No React here: screens call `authController.*`, and src/components/auth/AuthRoot.tsx
// draws the lock screen and PIN prompts from `authController.getState()`.
import type { Staff } from '../types';
import { appendAudit } from '../audit/audit';
import { can, PERMISSION_LABELS, PIN_REQUIRED, type Permission } from './permissions';
import { checkNewPin, checkStaffPin, hasPin, needsAdminSetup, setStaffPin, type PinCheck, type PinRuleError } from './credentials';
import { getSessionActor, markPinEntered, PIN_GRACE_MS, setSessionActor, withinPinGrace } from './session';

export type LockStep =
  | { kind: 'pick' }                                   // choose who you are + PIN
  | { kind: 'change'; staffId: number }                // must choose a new PIN
  | { kind: 'admin-setup'; staffId: number }           // no Admin has a PIN yet
  | { kind: 'admin-reset'; targetId: number };         // Admin sets a PIN for someone

export interface LockState {
  mode: 'login' | 'switch';
  selectedId: number | null;
  step: LockStep;
  error: string | null;
  busy: boolean;
}

export interface PromptState {
  permission: Permission;
  reason: string;
  approvers: Staff[];
  selectedId: number;
  error: string | null;
  busy: boolean;
}

export interface AuthState {
  ready: boolean;
  actor: Staff | null;
  staff: Staff[];
  lock: LockState | null;
  prompt: PromptState | null;
}

type Listener = () => void;

function pinError(r: Exclude<PinCheck, { ok: true }>, now: number): string {
  switch (r.reason) {
    case 'locked': {
      const mins = Math.max(1, Math.ceil(((r.lockedUntil ?? now) - now) / 60_000));
      return `Too many wrong PINs. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`;
    }
    case 'no-pin':
      return 'No PIN set yet. An Admin can set one with "Forgot PIN?".';
    case 'inactive':
      return 'This staff member is inactive.';
    default:
      return `Wrong PIN. ${r.attemptsLeft} ${r.attemptsLeft === 1 ? 'try' : 'tries'} left before a 5-minute lock.`;
  }
}

function ruleError(e: PinRuleError): string {
  if (e === 'format') return 'PIN must be 4 to 6 digits.';
  if (e === 'default') return 'Choose a PIN other than 0000 or 1234.';
  return 'The two PINs do not match.';
}

export class AuthController {
  private state: AuthState = { ready: false, actor: null, staff: [], lock: null, prompt: null };
  private listeners = new Set<Listener>();
  private promptResolve: ((ok: boolean) => void) | null = null;
  /** Approvals given by an Admin for someone else: permission → valid until (2 minutes). */
  private approvedUntil = new Map<Permission, number>();
  private switchResolve: ((ok: boolean) => void) | null = null;
  now: () => number = () => Date.now();

  getState(): AuthState {
    return this.state;
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private set(patch: Partial<AuthState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  private patchLock(patch: Partial<LockState>): void {
    if (this.state.lock) this.set({ lock: { ...this.state.lock, ...patch } });
  }

  private patchPrompt(patch: Partial<PromptState>): void {
    if (this.state.prompt) this.set({ prompt: { ...this.state.prompt, ...patch } });
  }

  private active(): Staff[] {
    return this.state.staff.filter((s) => s.isActive !== false);
  }

  private byId(id: number | null): Staff | undefined {
    return id === null ? undefined : this.state.staff.find((s) => s.id === id);
  }

  /** Called by App once staff are loaded (and PINs converted). Shows the lock screen. */
  start(staff: Staff[], lastStaffId: number | null): void {
    const active = staff.filter((s) => s.isActive !== false);
    const preselect = active.find((s) => s.id === lastStaffId)?.id ?? active[0]?.id ?? null;
    this.set({ ready: true, staff, actor: null, lock: this.initialLock('login', preselect, staff), prompt: null });
    setSessionActor(null);
  }

  /** Keep the controller's staff list in sync with App state. */
  setStaff(staff: Staff[]): void {
    // Keep the signed-in person's record fresh; sign out if they were removed or deactivated.
    let actor = this.state.actor;
    if (actor) {
      const updated = staff.find((s) => s.id === actor!.id);
      actor = updated && updated.isActive !== false ? updated : null;
    }
    this.set({ staff, actor });
    setSessionActor(actor);
    if (!actor && this.state.ready && !this.state.lock) {
      this.set({ lock: this.initialLock('login', null, staff) });
    }
  }

  private initialLock(mode: 'login' | 'switch', selectedId: number | null, staff: Staff[]): LockState {
    if (needsAdminSetup(staff)) {
      const admin = staff.find((s) => s.role === 'ADMIN' && s.isActive !== false);
      if (admin) return { mode, selectedId: admin.id, step: { kind: 'admin-setup', staffId: admin.id }, error: null, busy: false };
    }
    return { mode, selectedId, step: { kind: 'pick' }, error: null, busy: false };
  }

  can(perm: Permission): boolean {
    return can(this.state.actor, perm);
  }

  // ---------- lock screen ----------

  selectStaff(id: number): void {
    this.patchLock({ selectedId: id, error: null, step: { kind: 'pick' } });
  }

  /** "Forgot PIN?": an Admin sets a new PIN for the selected person. */
  startAdminReset(): void {
    const id = this.state.lock?.selectedId;
    if (id !== null && id !== undefined) this.patchLock({ step: { kind: 'admin-reset', targetId: id }, error: null });
  }

  backToPick(): void {
    this.patchLock({ step: { kind: 'pick' }, error: null });
  }

  /** Opens the lock screen to switch user. Resolves true when someone signed in. */
  openSwitch(target?: Staff): Promise<boolean> {
    if (this.state.lock) return Promise.resolve(false);
    this.set({ lock: this.initialLock('switch', target?.id ?? this.state.actor?.id ?? null, this.state.staff) });
    return new Promise((resolve) => (this.switchResolve = resolve));
  }

  cancelSwitch(): void {
    if (this.state.lock?.mode !== 'switch') return;
    this.set({ lock: null });
    this.switchResolve?.(false);
    this.switchResolve = null;
  }

  async submitLogin(pin: string): Promise<void> {
    const lock = this.state.lock;
    const staff = this.byId(lock?.selectedId ?? null);
    if (!lock || !staff || lock.busy) return;
    this.patchLock({ busy: true, error: null });
    const r = await checkStaffPin(staff, pin, this.now());
    if (!r.ok) {
      this.patchLock({ busy: false, error: pinError(r, this.now()) });
      return;
    }
    markPinEntered(staff.id, this.now());
    if (r.mustChange) {
      this.patchLock({ busy: false, step: { kind: 'change', staffId: staff.id } });
      return;
    }
    this.finishSignIn(staff);
  }

  /** New PIN for yourself (forced change, or first Admin setup). */
  async submitNewPin(pin: string, confirm: string): Promise<void> {
    const lock = this.state.lock;
    if (!lock || lock.busy || (lock.step.kind !== 'change' && lock.step.kind !== 'admin-setup')) return;
    const staff = this.byId(lock.step.staffId);
    if (!staff) return;
    const rule = checkNewPin(pin, confirm);
    if (rule) {
      this.patchLock({ error: ruleError(rule) });
      return;
    }
    this.patchLock({ busy: true, error: null });
    await setStaffPin(staff.id, pin, false);
    appendAudit(lock.step.kind === 'admin-setup' ? 'auth.admin.setup' : 'auth.pin.changed', { actor: staff, target: staff.name, details: { staffId: staff.id } });
    markPinEntered(staff.id, this.now());
    this.finishSignIn(staff);
  }

  /** Admin approves with their PIN and sets a temporary PIN that the person must change. */
  async submitAdminReset(adminId: number, adminPin: string, newPin: string): Promise<void> {
    const lock = this.state.lock;
    if (!lock || lock.busy || lock.step.kind !== 'admin-reset') return;
    const admin = this.byId(adminId);
    const target = this.byId(lock.step.targetId);
    if (!admin || !target) return;
    if (!can(admin, 'staff.manage')) {
      this.patchLock({ error: 'Only an Admin can set PINs.' });
      return;
    }
    if (!/^\d{4,6}$/.test(newPin)) {
      this.patchLock({ error: 'PIN must be 4 to 6 digits.' });
      return;
    }
    this.patchLock({ busy: true, error: null });
    const r = await checkStaffPin(admin, adminPin, this.now());
    if (!r.ok) {
      this.patchLock({ busy: false, error: pinError(r, this.now()) });
      return;
    }
    await setStaffPin(target.id, newPin, true);
    appendAudit('auth.pin.reset', { actor: admin, target: target.name, details: { staffId: target.id } });
    this.patchLock({ busy: false, step: { kind: 'pick' }, selectedId: target.id, error: null });
  }

  private finishSignIn(staff: Staff): void {
    const prev = this.state.actor;
    const mode = this.state.lock?.mode;
    this.set({ actor: staff, lock: null });
    setSessionActor(staff);
    this.approvedUntil.clear(); // approvals belong to the previous person
    appendAudit(mode === 'switch' && prev && prev.id !== staff.id ? 'auth.switch' : 'auth.login', {
      actor: staff,
      target: staff.name,
      details: prev && prev.id !== staff.id ? { from: prev.name } : undefined
    });
    this.switchResolve?.(true);
    this.switchResolve = null;
  }

  /** Locks the app (lock screen with no cancel). */
  lock(): void {
    const id = this.state.actor?.id ?? null;
    this.set({ actor: null, lock: this.initialLock('login', id, this.state.staff) });
    setSessionActor(null);
  }

  // ---------- sensitive actions ----------

  /**
   * Resolves true if the action may go ahead.
   * - Allowed, no PIN needed for this action → true at once.
   * - Allowed, PIN needed → asks for your PIN (not again within 2 minutes).
   * - Not allowed → asks for the PIN of someone who is (an Admin).
   */
  /** True if this action may go ahead right now without asking (allowed + recent PIN, or recent approval). */
  isApprovedNow(perm: Permission): boolean {
    const actor = getSessionActor();
    if (can(actor, perm) && (!PIN_REQUIRED.has(perm) || withinPinGrace(actor!.id, this.now()))) return true;
    return (this.approvedUntil.get(perm) ?? 0) > this.now();
  }

  requirePermission(perm: Permission, reason?: string): Promise<boolean> {
    const actor = getSessionActor();
    const allowed = can(actor, perm);
    if (allowed && (!PIN_REQUIRED.has(perm) || withinPinGrace(actor!.id, this.now()))) return Promise.resolve(true);
    if (!allowed && (this.approvedUntil.get(perm) ?? 0) > this.now()) return Promise.resolve(true);
    if (this.state.prompt) return Promise.resolve(false);
    const approvers = allowed ? [actor!] : this.active().filter((s) => can(s, perm) && hasPin(s.id));
    if (approvers.length === 0) {
      appendAudit('auth.denied', { details: { permission: perm, reason: 'no approver' } });
      return Promise.resolve(false);
    }
    this.set({
      prompt: { permission: perm, reason: reason ?? PERMISSION_LABELS[perm], approvers, selectedId: approvers[0].id, error: null, busy: false }
    });
    return new Promise((resolve) => (this.promptResolve = resolve));
  }

  selectApprover(id: number): void {
    this.patchPrompt({ selectedId: id, error: null });
  }

  async submitPrompt(pin: string): Promise<void> {
    const p = this.state.prompt;
    if (!p || p.busy) return;
    const approver = p.approvers.find((s) => s.id === p.selectedId);
    if (!approver) return;
    this.patchPrompt({ busy: true, error: null });
    const r = await checkStaffPin(approver, pin, this.now());
    if (!r.ok) {
      this.patchPrompt({ busy: false, error: pinError(r, this.now()) });
      return;
    }
    markPinEntered(approver.id, this.now());
    const actor = getSessionActor();
    if (!actor || actor.id !== approver.id) {
      appendAudit('auth.approval', { target: approver.name, details: { permission: p.permission, approvedBy: approver.name } });
      // Same approval covers repeated edits for 2 minutes (e.g. typing in a closed day's purchase rows).
      this.approvedUntil.set(p.permission, this.now() + PIN_GRACE_MS);
    }
    this.set({ prompt: null });
    this.promptResolve?.(true);
    this.promptResolve = null;
  }

  cancelPrompt(): void {
    if (!this.state.prompt) return;
    this.set({ prompt: null });
    this.promptResolve?.(false);
    this.promptResolve = null;
  }
}

export const authController = new AuthController();
