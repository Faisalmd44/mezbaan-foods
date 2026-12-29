// Phase 4d: suppliers and payables (Purchase → Suppliers).
// Phase 6e: rebuilt with the kit; same rules and permissions.
import React, { useState } from 'react';
import { AlertTriangle, HandCoins, Pencil, Phone, Plus, Trash2, Truck } from 'lucide-react';
import { formatPrice } from '../utils/format';
import { authController } from '../auth/authController';
import { allowChangeOn } from '../closing/guards';
import { toDateKey } from '../finance/profit';
import {
  addSupplier, addSupplierPayment, creditPurchases, deleteSupplierPayment, loadSupplierPayments, loadSuppliers,
  removeSupplier, supplierBalances, updateSupplier, updateSupplierPayment, type Supplier, type SupplierPayment
} from '../suppliers/suppliers';
import { Badge, Button, Card, Chip, EmptyState, Input, Modal, cn } from '../ui';
import { FOCUS_RING } from '../ui/styles';

const today = () => toDateKey(Date.now());
const rupees = (n: number) => `₹${formatPrice(n)}`;

const ErrorLine = ({ text }: { text: string | null }) =>
  text ? (
    <p role="alert" className="rounded-control border border-danger/25 bg-danger-soft px-3 py-2 text-[13px] font-medium text-danger">
      {text}
    </p>
  ) : null;

export function SupplierForm({ initial, onClose }: { initial: Supplier | null; onClose: (saved: Supplier | null) => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [phone, setPhone] = useState(initial?.phone ?? '');
  const [note, setNote] = useState(initial?.note ?? '');
  const [opening, setOpening] = useState(initial ? String(initial.openingBalance || '') : '');
  const [error, setError] = useState<string | null>(null);
  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const perm = initial ? 'suppliers.manage' : 'suppliers.add';
    if (!(await authController.requirePermission(perm, initial ? 'changing a supplier' : 'adding a supplier'))) return;
    const input = { name, phone, note, openingBalance: opening === '' ? 0 : parseFloat(opening) };
    const r = initial ? updateSupplier(initial.id, input) : addSupplier(input);
    if (!r.ok) return setError(r.error);
    onClose(r.value);
  };
  return (
    <Modal
      open
      size="sm"
      onClose={() => onClose(null)}
      title={initial ? 'Edit supplier' : 'Add supplier'}
      footer={
        <>
          <Button variant="secondary" onClick={() => onClose(null)}>
            Cancel
          </Button>
          <Button size="lg" onClick={() => submit()}>
            Save
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Salim Chicken Centre" />
        <Input label="Phone (optional)" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        <Input label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <Input
          label="Already owed to them (optional)"
          numeric
          type="number"
          step="any"
          min="0"
          prefix="₹"
          value={opening}
          onChange={(e) => setOpening(e.target.value)}
          placeholder="0"
        />
        <ErrorLine text={error} />
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </Modal>
  );
}

function PaymentForm({ supplierId, initial, onClose }: { supplierId: string; initial: SupplierPayment | null; onClose: (saved: boolean) => void }) {
  const [amount, setAmount] = useState(initial ? String(initial.amount) : '');
  const [dateKey, setDateKey] = useState(initial?.dateKey ?? today());
  const [method, setMethod] = useState<'CASH' | 'UPI'>(initial?.method ?? 'CASH');
  const [note, setNote] = useState(initial?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const perm = initial ? 'suppliers.manage' : 'suppliers.add';
    if (!(await authController.requirePermission(perm, initial ? 'changing a supplier payment' : 'recording a supplier payment'))) return;
    if (!(await allowChangeOn(dateKey, 'a supplier payment'))) return; // Phase 4e
    if (initial && initial.dateKey !== dateKey && !(await allowChangeOn(initial.dateKey, 'a supplier payment'))) return;
    const input = { supplierId, dateKey, amount: parseFloat(amount), method, note };
    const r = initial ? updateSupplierPayment(initial.id, input) : addSupplierPayment(input);
    if (!r.ok) return setError(r.error);
    onClose(true);
  };
  return (
    <Modal
      open
      size="sm"
      onClose={() => onClose(false)}
      title={initial ? 'Edit payment' : 'Pay supplier'}
      footer={
        <>
          <Button variant="secondary" onClick={() => onClose(false)}>
            Cancel
          </Button>
          <Button size="lg" onClick={() => submit()}>
            Save{parseFloat(amount) > 0 ? ` ${rupees(parseFloat(amount))}` : ''}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <Input
          label="Amount"
          numeric
          type="number"
          step="any"
          min="0"
          prefix="₹"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="text-lg font-bold"
        />
        <Input label="Date" type="date" max={today()} value={dateKey} onChange={(e) => setDateKey(e.target.value)} />
        <div>
          <p className="mb-1.5 text-[13px] font-medium text-ink">Paid by</p>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Paid by">
            <Chip block selected={method === 'CASH'} onClick={() => setMethod('CASH')}>
              Cash
            </Chip>
            <Chip block selected={method === 'UPI'} onClick={() => setMethod('UPI')}>
              UPI
            </Chip>
          </div>
        </div>
        <Input label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <ErrorLine text={error} />
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </Modal>
  );
}

/** Pick the supplier for a credit purchase row (or add one). */
export function SupplierPicker({ itemName, initialId, onClose }: { itemName: string; initialId?: string; onClose: (supplierId: string | null) => void }) {
  const [list, setList] = useState(() => loadSuppliers().filter((s) => s.isActive));
  const [selected, setSelected] = useState<string | undefined>(initialId && list.some((s) => s.id === initialId) ? initialId : list[0]?.id);
  const [adding, setAdding] = useState(list.length === 0);
  if (adding) {
    return (
      <SupplierForm
        initial={null}
        onClose={(s) => {
          if (!s) return list.length ? setAdding(false) : onClose(null);
          const next = loadSuppliers().filter((x) => x.isActive);
          setList(next);
          setSelected(s.id);
          setAdding(false);
        }}
      />
    );
  }
  return (
    <Modal
      open
      size="sm"
      onClose={() => onClose(null)}
      title={`Credit purchase: ${itemName}`}
      description="Who gave this on credit? It is added to what you owe them."
      footer={
        <>
          <Button variant="secondary" onClick={() => onClose(null)}>
            Cancel
          </Button>
          <Button size="lg" disabled={!selected} onClick={() => selected && onClose(selected)}>
            Mark as credit
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap gap-2" role="group" aria-label="Supplier">
        {list.map((s) => (
          <Chip key={s.id} selected={s.id === selected} onClick={() => setSelected(s.id)}>
            {s.name}
          </Chip>
        ))}
        <Chip onClick={() => setAdding(true)} className="border-dashed text-brand-text">
          <Plus className="h-4 w-4" /> New supplier
        </Chip>
      </div>
    </Modal>
  );
}

export const SuppliersPanel: React.FC = () => {
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);
  const isAdmin = authController.can('suppliers.manage');
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<{ kind: 'supplier'; s: Supplier | null } | { kind: 'payment'; supplierId: string; p: SupplierPayment | null } | null>(null);
  void tick;
  const { rows, totalOwed, unassignedCredit } = supplierBalances();
  const visibleRows = rows.filter((r) => r.supplier.isActive || r.balance !== 0);
  const open = rows.find((r) => r.supplier.id === openId);
  const history = open
    ? [
        ...creditPurchases()
          .filter((c) => c.supplierId === open.supplier.id)
          .map((c) => ({ key: `c_${c.dateKey}_${c.itemId}`, date: c.dateKey, label: `${c.itemName} ${c.qty} × ${rupees(c.rate)}`, amount: c.amount, payment: null as SupplierPayment | null })),
        ...loadSupplierPayments()
          .filter((p) => p.supplierId === open.supplier.id)
          .map((p) => ({ key: p.id, date: p.dateKey, label: `Paid · ${p.method === 'CASH' ? 'Cash' : 'UPI'}${p.note ? ` · ${p.note}` : ''}`, amount: -p.amount, payment: p })),
      ].sort((a, b) => b.date.localeCompare(a.date))
    : [];

  const remove = async (s: Supplier) => {
    if (!(await authController.requirePermission('suppliers.manage', 'removing a supplier'))) return;
    if (!window.confirm(`Remove ${s.name}? Suppliers with history are kept as inactive.`)) return;
    removeSupplier(s.id);
    setOpenId(null);
    refresh();
  };
  const removePayment = async (p: SupplierPayment) => {
    if (!(await authController.requirePermission('suppliers.manage', 'deleting a supplier payment'))) return;
    if (!(await allowChangeOn(p.dateKey, 'deleting a supplier payment'))) return;
    if (!window.confirm(`Delete payment of ₹${formatPrice(p.amount)}?`)) return;
    deleteSupplierPayment(p.id);
    refresh();
  };

  return (
    <div className="space-y-4">
      <Card padding="lg" className="space-y-4">
        <div>
          <p className="text-[13px] font-medium text-muted">You owe suppliers</p>
          <p className="mt-1 text-[32px] font-bold leading-10 tracking-tight tabular-nums text-ink">{rupees(totalOwed)}</p>
        </div>
        {unassignedCredit > 0 && (
          <p className="flex gap-2 rounded-control border border-warning/25 bg-warning-soft px-3 py-2 text-[13px] text-ink">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            <span>
              {rupees(unassignedCredit)} of credit purchases have no supplier. Tap their "Credit" chip in the daily list to choose one.
            </span>
          </p>
        )}
        <Button size="lg" fullWidth leftIcon={<Plus className="h-5 w-5" />} onClick={() => setForm({ kind: 'supplier', s: null })}>
          Add supplier
        </Button>
      </Card>

      <Card padding="none">
        {visibleRows.length === 0 ? (
          <EmptyState icon={<Truck />} title="No suppliers yet" description="Add the shops you buy from on credit to track what you owe them." />
        ) : (
          <ul className="divide-y divide-line">
            {visibleRows.map((r) => (
              <li key={r.supplier.id}>
                <button
                  type="button"
                  onClick={() => setOpenId(r.supplier.id)}
                  className={cn('flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-2', FOCUS_RING)}
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface-2 text-ink">
                    <Truck className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold text-ink">{r.supplier.name}</span>
                      {!r.supplier.isActive && (
                        <Badge size="sm" tone="neutral">
                          Inactive
                        </Badge>
                      )}
                    </p>
                    <p className="truncate text-[12px] text-muted tabular-nums">
                      Credit {rupees(r.credit)} · Paid {rupees(r.paid)}
                      {r.opening ? ` · Opening ${rupees(r.opening)}` : ''}
                    </p>
                  </div>
                  <span className={cn('shrink-0 text-[15px] font-bold tabular-nums', r.balance > 0 ? 'text-danger' : 'text-success')}>{rupees(r.balance)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {open && !form && (
        <Modal
          open
          size="md"
          onClose={() => setOpenId(null)}
          title={open.supplier.name}
          description={open.supplier.note || undefined}
          footer={
            isAdmin ? (
              <>
                <Button variant="secondary" className="text-danger" leftIcon={<Trash2 className="h-4 w-4" />} onClick={() => remove(open.supplier)}>
                  Remove
                </Button>
                <Button variant="secondary" leftIcon={<Pencil className="h-4 w-4" />} onClick={() => setForm({ kind: 'supplier', s: open.supplier })}>
                  Edit supplier
                </Button>
              </>
            ) : undefined
          }
        >
          <div className="space-y-4">
            <dl className="grid grid-cols-3 gap-2">
              {([
                ['Credit', rupees(open.credit + open.opening), 'text-ink'],
                ['Paid', rupees(open.paid), 'text-success'],
                ['You owe', rupees(open.balance), open.balance > 0 ? 'text-danger' : 'text-success'],
              ] as const).map(([label, value, tone]) => (
                <div key={label} className="rounded-control bg-surface-2 px-3 py-2">
                  <dt className="text-[12px] text-muted">{label}</dt>
                  <dd className={cn('text-sm font-semibold tabular-nums', tone)}>{value}</dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-wrap gap-2">
              <Button size="lg" className="flex-1" leftIcon={<HandCoins className="h-5 w-5" />} onClick={() => setForm({ kind: 'payment', supplierId: open.supplier.id, p: null })}>
                Pay supplier
              </Button>
              {open.supplier.phone && (
                <a
                  href={`tel:${open.supplier.phone.replace(/[^\d+]/g, '')}`}
                  aria-label={`Call ${open.supplier.name}`}
                  className={cn('inline-flex min-h-[52px] items-center gap-2 rounded-control border border-line bg-surface px-4 text-sm font-semibold text-ink hover:bg-surface-2', FOCUS_RING)}
                >
                  <Phone className="h-4 w-4" /> {open.supplier.phone}
                </a>
              )}
            </div>
            <section>
              <h3 className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-muted">History</h3>
              <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-control border border-line">
                {open.opening > 0 && (
                  <li className="flex items-center justify-between gap-3 px-3 py-2.5 text-[13px]">
                    <span className="text-ink">Opening balance</span>
                    <span className="font-semibold tabular-nums text-ink">{rupees(open.opening)}</span>
                  </li>
                )}
                {history.length === 0 && <li className="px-3 py-3 text-[13px] text-muted">No purchases or payments yet.</li>}
                {history.map((h) => (
                  <li key={h.key} className="flex items-center gap-2 py-1.5 pl-3 pr-1">
                    <div className="min-w-0 flex-1 py-1">
                      <p className="truncate text-[13px] font-medium text-ink">{h.label}</p>
                      <p className="text-[12px] text-muted tabular-nums">{h.date}</p>
                    </div>
                    <span className={cn('shrink-0 text-[13px] font-semibold tabular-nums', h.amount < 0 ? 'text-success' : 'text-ink')}>
                      {h.amount < 0 ? '−' : ''}
                      {rupees(Math.abs(h.amount))}
                    </span>
                    {isAdmin && h.payment && (
                      <>
                        <Button variant="ghost" size="icon" aria-label="Edit payment" onClick={() => setForm({ kind: 'payment', supplierId: open.supplier.id, p: h.payment })}>
                          <Pencil className="h-4 w-4 text-muted" />
                        </Button>
                        <Button variant="ghost" size="icon" aria-label="Delete payment" onClick={() => removePayment(h.payment!)}>
                          <Trash2 className="h-4 w-4 text-danger" />
                        </Button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </Modal>
      )}

      {form?.kind === 'supplier' && (
        <SupplierForm
          initial={form.s}
          onClose={(saved) => {
            setForm(null);
            if (saved) refresh();
          }}
        />
      )}
      {form?.kind === 'payment' && (
        <PaymentForm
          supplierId={form.supplierId}
          initial={form.p}
          onClose={(saved) => {
            setForm(null);
            if (saved) refresh();
          }}
        />
      )}
    </div>
  );
};
