// Lock screen and PIN prompts (Phase 3). Styling reuses the app's existing
// cards, inputs and buttons; existing screens are not changed.
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Lock, ShieldCheck, X } from 'lucide-react';
import { authController, type AuthState } from '../../auth/authController';
import { can } from '../../auth/permissions';
import { hasPin } from '../../auth/credentials';

export function useAuthState(): AuthState {
  return useSyncExternalStore(
    (l) => authController.subscribe(l),
    () => authController.getState()
  );
}

const roleLabel: Record<string, string> = {
  ADMIN: 'Admin', CASHIER: 'Cashier', FOOD_MAKER: 'Food Maker', KITCHEN_HELPER: 'Kitchen Helper', WORKER: 'Worker'
};

const inputCls = 'w-full px-3 py-2.5 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-base font-bold tracking-[0.4em] text-center text-[#1E1E24] focus:outline-hidden focus:border-[#1E1E24]';
const primaryBtn = 'w-full py-2.5 rounded-xl bg-[#1E1E24] text-white text-sm font-bold active:scale-[0.98] transition-transform disabled:opacity-50';
const secondaryBtn = 'w-full py-2.5 rounded-xl border border-[#E2E4E8] text-xs font-semibold text-[#6B6B75]';

function PinInput(props: { value: string; onChange: (v: string) => void; autoFocus?: boolean; placeholder?: string; label: string }) {
  return (
    <label className="block">
      <span className="block text-xs font-semibold text-[#1E1E24] mb-1">{props.label}</span>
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
  return <p className="text-xs text-red-600 bg-red-50 p-2 rounded-lg border border-red-200">{text}</p>;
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
    <div className="fixed inset-0 z-[60] bg-[#F8F9FA] overflow-y-auto pt-[env(safe-area-inset-top,0px)]">
      <div className="max-w-sm mx-auto px-4 py-10">
        <div className="flex items-center gap-2 justify-center mb-6">
          <img src="/mezbaan-logo.png" alt="" className="w-9 h-9 rounded-lg object-contain bg-[#1E1E24] p-1" onError={(e) => ((e.target as HTMLElement).style.display = 'none')} />
          <h1 className="font-bold text-[#1E1E24] text-lg tracking-tight">MEZBAAN</h1>
        </div>

        <div className="bg-white rounded-2xl border border-[#E2E4E8] p-5 shadow-xs space-y-4">
          {step.kind === 'pick' && (
            <form className="space-y-4" onSubmit={(e) => submit(e, () => authController.submitLogin(pin))}>
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-[#FF6B35]" />
                <h2 className="font-bold text-[#1E1E24] text-base">{lock.mode === 'switch' ? 'Switch user' : 'Who is using the app?'}</h2>
              </div>
              <div className="flex flex-wrap gap-2">
                {active.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => authController.selectStaff(s.id)}
                    className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all ${
                      s.id === lock.selectedId ? 'bg-[#1E1E24] text-white border-[#1E1E24]' : 'bg-[#F8F9FA] text-[#1E1E24] border-[#E2E4E8]'
                    }`}
                  >
                    {s.name}
                    <span className={`block text-[10px] font-semibold ${s.id === lock.selectedId ? 'text-white/70' : 'text-[#6B6B75]'}`}>{roleLabel[s.role] ?? s.role}</span>
                  </button>
                ))}
              </div>
              {selected && <PinInput label={`PIN for ${selected.name}`} value={pin} onChange={setPin} autoFocus />}
              <ErrorText text={lock.error} />
              <button type="submit" className={primaryBtn} disabled={!selected || pin.length < 4 || lock.busy}>
                {lock.busy ? 'Checking…' : 'Unlock'}
              </button>
              <div className="flex items-center justify-between">
                <button type="button" onClick={() => authController.startAdminReset()} disabled={!selected} className="text-[11px] font-semibold text-[#FF6B35]">
                  Forgot PIN? / Set PIN
                </button>
                {lock.mode === 'switch' && (
                  <button type="button" onClick={() => authController.cancelSwitch()} className="text-[11px] font-semibold text-[#6B6B75]">
                    Cancel
                  </button>
                )}
              </div>
            </form>
          )}

          {(step.kind === 'change' || step.kind === 'admin-setup') && (
            <form className="space-y-4" onSubmit={(e) => submit(e, () => authController.submitNewPin(pin, pin2))}>
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#FF6B35]" />
                <h2 className="font-bold text-[#1E1E24] text-base">
                  {step.kind === 'admin-setup' ? `Set the PIN for ${selected?.name ?? 'Admin'}` : 'Choose your own PIN'}
                </h2>
              </div>
              <p className="text-xs text-[#6B6B75]">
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
                <ShieldCheck className="w-4 h-4 text-[#FF6B35]" />
                <h2 className="font-bold text-[#1E1E24] text-base">Set a PIN for {state.staff.find((s) => s.id === step.targetId)?.name}</h2>
              </div>
              {admins.length === 0 ? (
                <p className="text-xs text-[#6B6B75]">No Admin with a PIN is available to approve this.</p>
              ) : (
                <>
                  <label className="block">
                    <span className="block text-xs font-semibold text-[#1E1E24] mb-1">Admin approving</span>
                    <select
                      value={adminId ?? ''}
                      onChange={(e) => setAdminId(Number(e.target.value))}
                      className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs font-bold text-[#1E1E24]"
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
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
      <div className="bg-white rounded-2xl max-w-sm w-full shadow-2xl overflow-hidden">
        <div className="p-4 border-b border-[#E2E4E8] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-[#FF6B35]" />
            <h3 className="font-bold text-[#1E1E24] text-base">{needsApproval ? 'Admin approval needed' : 'Enter your PIN'}</h3>
          </div>
          <button type="button" onClick={() => authController.cancelPrompt()} className="text-neutral-400 hover:text-neutral-700">
            <X className="w-5 h-5" />
          </button>
        </div>
        <form
          className="p-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            authController.submitPrompt(pin);
          }}
        >
          <p className="text-xs text-[#6B6B75]">PIN needed for {p.reason}.</p>
          {p.approvers.length > 1 && (
            <select
              value={p.selectedId}
              onChange={(e) => authController.selectApprover(Number(e.target.value))}
              className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs font-bold text-[#1E1E24]"
            >
              {p.approvers.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          )}
          <PinInput label={`PIN for ${approver?.name ?? ''}`} value={pin} onChange={setPin} autoFocus />
          <ErrorText text={p.error} />
          <div className="pt-1 flex gap-2">
            <button type="button" onClick={() => authController.cancelPrompt()} className="flex-1 py-2.5 rounded-xl border border-[#E2E4E8] text-xs font-semibold text-[#6B6B75]">
              Cancel
            </button>
            <button type="submit" disabled={pin.length < 4 || p.busy} className="flex-1 py-2.5 rounded-xl bg-[#1E1E24] text-white text-xs font-bold disabled:opacity-50">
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
    return <div className="fixed inset-0 z-[60] bg-[#F8F9FA]" />;
  }
  return (
    <>
      {state.lock && <LockScreen state={state} />}
      {state.prompt && <PinPrompt state={state} />}
    </>
  );
}
