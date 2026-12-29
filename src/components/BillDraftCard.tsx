// Phase 7a: the bill draft made from what was said or typed in the AI
// assistant. The cashier checks it here, fixes anything unclear with a tap,
// then opens it in Billing (normal checkout) or saves it directly.
import { useMemo, useState } from 'react';
import { AlertTriangle, Check, Minus, Plus, ReceiptText, Search, ShoppingBag, Wand2, X } from 'lucide-react';
import type { MenuItem } from '../types';
import { formatPrice } from '../utils/format';
import { Badge, Button, Chip, Input, cn } from '../ui';
import { FOCUS_RING } from '../ui/styles';
import { REASON_TEXT, addItem, draftTotals, dropUnknown, markSure, needsCheck, setPayment, setQty, swapItem, type BillDraft } from '../voice/draft';
import { suggestDishes } from '../voice/parseBill';
import { loadCustomAliases, setCustomAliases } from '../voice/aliases';
import { getGstEnabled, getGstRate } from '../data/storage';
import { authController } from '../auth/authController';

const rupees = (n: number) => `₹${formatPrice(n)}`;

interface Props {
  draft: BillDraft;
  menu: MenuItem[];
  onChange: (d: BillDraft) => void;
  onCancel: () => void;
  onOpenInBilling: () => void;
  onSave: () => void;
  saving?: boolean;
}

export function BillDraftCard({ draft, menu, onChange, onCancel, onOpenInBilling, onSave, saving = false }: Props) {
  const [fixing, setFixing] = useState<string | null>(null);
  const [remember, setRemember] = useState(false);
  const [aliasNote, setAliasNote] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const totals = useMemo(() => draftTotals(draft, getGstEnabled(), getGstRate()), [draft]);
  const byId = useMemo(() => new Map(menu.map((m) => [m.id, m])), [menu]);
  const suggestions = useMemo(() => {
    if (!fixing) return [];
    const q = search.trim().toLowerCase();
    // Typing searches the whole menu; otherwise show dishes that sound like the word.
    return q ? menu.filter((m) => m.name.toLowerCase().includes(q)).slice(0, 8) : suggestDishes(fixing, menu, loadCustomAliases());
  }, [fixing, menu, search]);
  const mayAlias = authController.can('menu.manage');
  const check = needsCheck(draft);

  const pick = (item: MenuItem) => {
    if (!fixing) return;
    const next = addItem(draft, item, 1, fixing);
    if (remember && mayAlias) {
      const current = loadCustomAliases()[String(item.id)] ?? [];
      const r = setCustomAliases(item, [...current, fixing], menu);
      setAliasNote(r.ok ? `"${fixing}" now means ${item.name}.` : r.error);
    }
    onChange(next);
    setFixing(null);
    setRemember(false);
    setSearch('');
  };

  return (
    <div className="space-y-3 rounded-card border border-warning/25 bg-warning-soft p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold text-ink">
          <ReceiptText className="h-4 w-4 shrink-0 text-warning" />
          <span className="truncate">{draft.customerName ?? 'Walk-in'}</span>
        </p>
        <span className="text-[17px] font-bold tabular-nums text-ink">{rupees(totals.total)}</span>
      </div>

      {/* Payment */}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Payment">
        {(['CASH', 'UPI', 'KHATA'] as const).map((p) => (
          <Chip key={p} selected={draft.payment === p} onClick={() => onChange(setPayment(draft, p))} className="px-3">
            {p === 'CASH' ? 'Cash' : p === 'UPI' ? 'UPI' : 'Khata'}
          </Chip>
        ))}
        {!draft.paymentHeard && <span className="text-[12px] text-muted">No payment heard: cash assumed</span>}
      </div>
      {draft.payment === 'KHATA' && !draft.customerName && (
        <p className="text-[12px] font-medium text-danger">Khata needs a customer name: say "Rahul ke khate mein…" or use Open in Billing.</p>
      )}

      {/* Lines */}
      {draft.lines.length === 0 ? (
        <p className="rounded-control bg-surface px-3 py-2 text-[13px] text-muted">No dish found yet. Tap a word below to pick the dish.</p>
      ) : (
        <ul className="divide-y divide-line rounded-control border border-line bg-surface">
          {draft.lines.map((l) => (
            <li key={l.itemId} className="space-y-1.5 px-3 py-2">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-semibold text-ink">{l.name}</p>
                  <p className="text-[12px] tabular-nums text-muted">
                    {rupees(l.unitPrice)} × {l.qty} = <span className="font-semibold text-ink">{rupees(l.unitPrice * l.qty)}</span>
                    {l.heard && <span className="ml-1 italic">· heard “{l.heard}”</span>}
                  </p>
                </div>
                <div className="flex items-center rounded-full border border-line">
                  <button type="button" aria-label={`One less ${l.name}`} onClick={() => onChange(setQty(draft, l.itemId, l.qty - 1))} className={cn('flex h-11 w-11 items-center justify-center rounded-full text-ink hover:bg-surface-2', FOCUS_RING)}>
                    <Minus className="h-4 w-4" />
                  </button>
                  <span className="min-w-6 text-center text-sm font-bold tabular-nums">{l.qty}</span>
                  <button type="button" aria-label={`One more ${l.name}`} onClick={() => onChange(setQty(draft, l.itemId, Math.floor(l.qty) + 1))} className={cn('flex h-11 w-11 items-center justify-center rounded-full text-ink hover:bg-surface-2', FOCUS_RING)}>
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </div>
              {l.uncertain && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="warning" size="sm">
                    <AlertTriangle className="h-3 w-3" /> {l.reason ? REASON_TEXT[l.reason] : 'Check'}
                  </Badge>
                  {l.alternatives.map((a) => {
                    const alt = byId.get(a.id);
                    return alt ? (
                      <Chip key={a.id} onClick={() => onChange(swapItem(draft, l.itemId, alt))} className="min-h-[36px] px-3 text-[12px]">
                        Use {a.name}
                      </Chip>
                    ) : null;
                  })}
                  <Chip onClick={() => onChange(markSure(draft, l.itemId))} className="min-h-[36px] px-3 text-[12px]">
                    <Check className="h-3.5 w-3.5" /> It's right
                  </Chip>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* Words that matched nothing */}
      {draft.unknown.length > 0 && (
        <div className="space-y-2">
          <p className="text-[12px] font-medium text-muted">Didn't catch these. Tap one to pick the dish:</p>
          <div className="flex flex-wrap gap-1.5">
            {draft.unknown.map((w, i) => (
              <span key={`${w}-${i}`} className="inline-flex items-center">
                <Chip
                  selected={fixing === w}
                  onClick={() => {
                    setFixing(fixing === w ? null : w);
                    setSearch('');
                  }}
                  className="min-h-[36px] rounded-r-none px-3 text-[12px]">
                  <Wand2 className="h-3.5 w-3.5" /> {w}
                </Chip>
                <button
                  type="button"
                  aria-label={`Ignore "${w}"`}
                  onClick={() => onChange(dropUnknown(draft, w))}
                  className={cn('-ml-px inline-flex h-9 w-9 items-center justify-center rounded-r-full border border-line bg-surface text-muted hover:text-ink', FOCUS_RING)}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            ))}
          </div>
          {fixing && (
            <div className="space-y-2 rounded-control border border-line bg-surface p-2">
              <Input
                type="text"
                inputMode="search"
                aria-label="Search the menu"
                placeholder="Search the menu"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                prefix={<Search />}
                wrapperClassName="space-y-0"
              />
              {suggestions.length === 0 ? (
                <p className="px-1 text-[12px] text-muted">{search.trim() ? 'No dish with that name.' : `No dish sounds like "${fixing}". Search the menu above.`}</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {suggestions.map((m) => (
                    <Chip key={m.id} onClick={() => pick(m)} className="min-h-[40px] px-3 text-[12px]">
                      {m.name}
                    </Chip>
                  ))}
                </div>
              )}
              {mayAlias && suggestions.length > 0 && (
                <label className="flex min-h-[40px] items-center gap-2 px-1 text-[12px] text-ink">
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-4 w-4 accent-brand" />
                  Remember "{fixing}" as a voice name for the dish I pick
                </label>
              )}
            </div>
          )}
        </div>
      )}
      {aliasNote && <p className="text-[12px] text-muted">{aliasNote}</p>}

      {check && <p className="text-[12px] font-medium text-warning">Check the lines marked above before saving.</p>}

      <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
        <Button variant="secondary" leftIcon={<ShoppingBag className="h-4 w-4" />} disabled={draft.lines.length === 0} onClick={onOpenInBilling}>
          Open in Billing
        </Button>
        <Button loading={saving} disabled={draft.lines.length === 0 || check} onClick={onSave}>
          Confirm & save
        </Button>
      </div>
      <Button variant="ghost" fullWidth className="text-muted" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}
