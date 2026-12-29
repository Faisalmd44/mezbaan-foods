// Lock screen and PIN prompts (Phase 3). Phase 6h: restyled with the kit's
// tokens and classes; the flows and checks are unchanged. These two layers
// keep their own overlays (z-60 lock, z-70 prompt) so they always sit above
// kit sheets (z-55) - see tests/designSystem.test.ts.
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Lock, ShieldCheck, X } from 'lucide-react';
import { authController, type AuthState } from '../../auth/authController';
import { can } from '../../auth/permissions';
import { hasPin } from '../../auth/credentials';
import { cn } from '../../ui';
import { FOCUS_RING, buttonClass, cardClass, inputClass } from '../../ui/styles';

export function useAuthState(): AuthState {
  return useSyncExternalStore(
    (l) => authController.subscribe(l),
    () => authController.getState()
  );
}

const roleLabel: Record<string, string> = {
  ADMIN: 'Admin', CASHIER: 'Cashier', FOOD_MAKER: 'Food Maker', KITCHEN_HELPER: 'Kitchen Helper', WORKER: 'Worker'
};

const inputCls = cn(inputClass(), 'min-h-[52px] text-center text-xl font-bold tracking-[0.5em]');
const primaryBtn = buttonClass({ variant: 'primary', size: 'lg', fullWidth: true });
const secondaryBtn = buttonClass({ variant: 'secondary', size: 'md', fullWidth: true });
const linkBtn = cn('inline-flex min-h-[44px] items-center rounded-control px-1 text-[13px] font-semibold disabled:opacity-50', FOCUS_RING);
const selectCls = inputClass();

function PinInput(props: { value: string; onChange: (v: string) => void; autoFocus?: boolean; placeholder?: string; label: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-ink">{props.label}</span>
      <input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={6}
        value={props.value}
        autoFocus={props.autoFocus}
        placeholder={props.placeholder ?? '••••'}
        onChange={(e) => props.onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
        className={inputCls}
      />
    </label>
  );
}

function ErrorText({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p role="alert" className="rounded-control border border-danger/25 bg-danger-soft px-3 py-2 text-[13px] font-medium text-danger">
      {text}
    </p>
  );
}

function LockScreen({ state }: { state: AuthState }) {
  const lock = state.lock!;
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [adminId, setAdminId] = useState<number | null>(null);
  const [adminPin, setAdminPin] = useState('');
  const active = state.staff.filter((s) => s.isActive !== false);
  const selected = state.staff.find((s) => s.id === lock.selectedId) ?? null;
  const admins = active.filter((s) => can(s, 'staff.manage') && hasPin(s.id));
  useEffect(() => {
    setPin('');
    setPin2('');
    setAdminPin('');
    setAdminId(admins[0]?.id ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lock.step.kind, lock.selectedId]);
  const step = lock.step;
  const submit = (e: React.FormEvent, fn: () => void) => {
    e.preventDefault();
    fn();
  };

  return (
    <div className="fixed inset-0 z-[60] overflow-y-auto bg-canvas pt-[env(safe-area-inset-top,0px)]">
      <div className="mx-auto max-w-sm px-4 py-12">
        <div className="mb-8 flex flex-col items-center gap-3">
          <img src="/mezbaan-logo.png" alt="" className="h-14 w-14 rounded-card bg-ink object-contain p-2 dark:bg-surface" onError={(e) => ((e.target as HTMLElement).style.display = 'none')} />
          <h1 className="text-[22px] font-bold tracking-tight text-ink">MEZBAAN</h1>
        </div>

        <div className={cn(cardClass({ padding: 'lg' }), 'space-y-5')}>
          {step.kind === 'pick' && (
            <form className="space-y-4" onSubmit={(e) => submit(e, () => authController.submitLogin(pin))}>
              <div className="flex items-center gap-2">
                <Lock className="h-5 w-5 text-brand" />
                <h2 className="text-[17px] font-semibold text-ink">{lock.mode === 'switch' ? 'Switch user' : 'Who is using the app?'}</h2>
              </div>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Staff">
                {active.map((s) => {
                  const on = s.id === lock.selectedId;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => authController.selectStaff(s.id)}
                      className={cn(
                        'flex min-h-[56px] items-center gap-2.5 rounded-control border px-3 py-2 text-left transition-colors',
                        FOCUS_RING,
                        on ? 'border-ink bg-ink text-surface' : 'border-line bg-surface text-ink hover:border-line-strong'
                      )}
                    >
                      <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[13px] font-bold', on ? 'bg-brand text-white' : 'bg-brand-soft text-brand-text')}>
                        {s.name.trim().charAt(0).toUpperCase() || '?'}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-semibold">{s.name}</span>
                        <span className={cn('block text-[11px]', on ? 'opacity-70' : 'text-muted')}>{roleLabel[s.role] ?? s.role}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {selected && <PinInput label={`PIN for ${selected.name}`} value={pin} onChange={setPin} autoFocus />}
              <ErrorText text={lock.error} />
              <button type="submit" className={primaryBtn} disabled={!selected || pin.length < 4 || lock.busy}>
                {lock.busy ? 'Checking…' : 'Unlock'}
              </button>
              <div className="flex items-center justify-between">
                <button type="button" onClick={() => authController.startAdminReset()} disabled={!selected} className={cn(linkBtn, 'text-brand-text')}>
                  Forgot PIN? / Set PIN
                </button>
                {lock.mode === 'switch' && (
                  <button type="button" onClick={() => authController.cancelSwitch()} className={cn(linkBtn, 'text-muted')}>
                    Cancel
                  </button>
                )}
              </div>
            </form>
          )}

          {(step.kind === 'change' || step.kind === 'admin-setup') && (
            <form className="space-y-4" onSubmit={(e) => submit(e, () => authController.submitNewPin(pin, pin2))}>
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-brand" />
                <h2 className="text-[17px] font-semibold text-ink">
                  {step.kind === 'admin-setup' ? `Set the PIN for ${selected?.name ?? 'Admin'}` : 'Choose your own PIN'}
                </h2>
              </div>
              <p className="text-[13px] text-muted">
                {step.kind === 'admin-setup'
                  ? 'No Admin PIN is set on this phone yet. Choose a 4–6 digit PIN. Keep it private.'
                  : 'Your current PIN is a starting PIN. Choose a new 4–6 digit PIN (not 0000 or 1234).'}
              </p>
              <PinInput label="New PIN" value={pin} onChange={setPin} autoFocus />
              <PinInput label="Type it again" value={pin2} onChange={setPin2} />
              <ErrorText text={lock.error} />
              <button type="submit" className={primaryBtn} disabled={pin.length < 4 || lock.busy}>
                {lock.busy ? 'Saving…' : 'Save PIN'}
              </button>
            </form>
          )}

          {step.kind === 'admin-reset' && (
            <form
              className="space-y-4"
              onSubmit={(e) => submit(e, () => adminId !== null && authController.submitAdminReset(adminId, adminPin, pin))}
            >
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-brand" />
                <h2 className="text-[17px] font-semibold text-ink">Set a PIN for {state.staff.find((s) => s.id === step.targetId)?.name}</h2>
              </div>
              {admins.length === 0 ? (
                <p className="text-[13px] text-muted">No Admin with a PIN is available to approve this.</p>
              ) : (
                <>
                  <label className="block">
                    <span className="mb-1.5 block text-[13px] font-medium text-ink">Admin approving</span>
                    <select
                      value={adminId ?? ''}
                      onChange={(e) => setAdminId(Number(e.target.value))}
                      className={selectCls}
                    >
                      <option value="" disabled>Choose Admin</option>
                      {admins.map((a) => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                  </label>
                  <PinInput label="Admin PIN" value={adminPin} onChange={setAdminPin} />
                  <PinInput label="Temporary PIN (they will change it)" value={pin} onChange={setPin} placeholder="4–6 digits" />
                </>
              )}
              <ErrorText text={lock.error} />
              <button type="submit" className={primaryBtn} disabled={adminId === null || adminPin.length < 4 || pin.length < 4 || lock.busy}>
                {lock.busy ? 'Saving…' : 'Set PIN'}
              </button>
              <button type="button" onClick={() => authController.backToPick()} className={secondaryBtn}>
                Back
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

function PinPrompt({ state }: { state: AuthState }) {
  const p = state.prompt!;
  const [pin, setPin] = useState('');
  useEffect(() => setPin(''), [p.selectedId]);
  const approver = p.approvers.find((s) => s.id === p.selectedId);
  const needsApproval = !state.actor || !p.approvers.some((a) => a.id === state.actor!.id);

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-overlay p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="pin-prompt-title" className="ui-sheet w-full max-w-sm overflow-hidden rounded-card border border-line bg-surface text-ink shadow-pop">
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          <div className="flex items-center gap-2">
            <Lock className="h-5 w-5 text-brand" />
            <h3 id="pin-prompt-title" className="text-[17px] font-semibold text-ink">{needsApproval ? 'Admin approval needed' : 'Enter your PIN'}</h3>
          </div>
          <button type="button" aria-label="Cancel" onClick={() => authController.cancelPrompt()} className={cn('-mr-2 inline-flex h-11 w-11 items-center justify-center rounded-control text-muted hover:bg-surface-2 hover:text-ink', FOCUS_RING)}>
            <X className="h-5 w-5" />
          </button>
        </div>
        <form
          className="space-y-4 px-5 py-4"
          onSubmit={(e) => {
            e.preventDefault();
            authController.submitPrompt(pin);
          }}
        >
          <p className="text-[13px] text-muted">PIN needed for {p.reason}.</p>
          {p.approvers.length > 1 && (
            <select
              value={p.selectedId}
              onChange={(e) => authController.selectApprover(Number(e.target.value))}
              aria-label="Approving Admin"
              className={selectCls}
            >
              {p.approvers.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          )}
          <PinInput label={`PIN for ${approver?.name ?? ''}`} value={pin} onChange={setPin} autoFocus />
          <ErrorText text={p.error} />
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button type="button" onClick={() => authController.cancelPrompt()} className={secondaryBtn}>
              Cancel
            </button>
            <button type="submit" disabled={pin.length < 4 || p.busy} className={buttonClass({ variant: 'primary', size: 'md', fullWidth: true })}>
              {p.busy ? 'Checking…' : 'Confirm'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** Renders the lock screen and PIN prompts on top of the app. */
export function AuthRoot() {
  const state = useAuthState();
  if (!state.ready) {
    return <div className="fixed inset-0 z-[60] bg-canvas" />;
  }
  return (
    <>
      {state.lock && <LockScreen state={state} />}
      {state.prompt && <PinPrompt state={state} />}
    </>
  );
}
