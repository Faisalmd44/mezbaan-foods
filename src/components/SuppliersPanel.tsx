// Phase 4d: suppliers and payables (Purchase → Suppliers). Existing card / modal styles.
import React, { useState } from 'react';
import { Plus, Pencil, Trash2, X } from 'lucide-react';
import { formatPrice } from '../utils/format';
import { authController } from '../auth/authController';
import { allowChangeOn } from '../closing/guards';
import { toDateKey } from '../finance/profit';
import {
  addSupplier, addSupplierPayment, creditPurchases, deleteSupplierPayment, loadSupplierPayments, loadSuppliers,
  removeSupplier, supplierBalances, updateSupplier, updateSupplierPayment, type Supplier, type SupplierPayment
} from '../suppliers/suppliers';

const field = 'w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs font-bold text-[#1E1E24]';
const toggle = (on: boolean) => `py-2 rounded-xl text-xs font-bold border ${on ? 'bg-[#1E1E24] text-white border-[#1E1E24]' : 'bg-[#F8F9FA] text-[#6B6B75] border-[#E2E4E8]'}`;
const today = () => toDateKey(Date.now());

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
      <div className="bg-white rounded-2xl max-w-sm w-full shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="p-4 border-b border-[#E2E4E8] flex items-center justify-between">
          <h3 className="font-bold text-[#1E1E24] text-base">{title}</h3>
          <button type="button" onClick={onClose} className="text-neutral-400 hover:text-neutral-700"><X className="w-5 h-5" /></button>
        </div>
        <div className="overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

const ErrorLine = ({ text }: { text: string | null }) =>
  text ? <p className="text-xs text-red-600 bg-red-50 p-2 rounded-lg border border-red-200">{text}</p> : null;

export function SupplierForm({ initial, onClose }: { initial: Supplier | null; onClose: (saved: Supplier | null) => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [phone, setPhone] = useState(initial?.phone ?? '');
  const [note, setNote] = useState(initial?.note ?? '');
  const [opening, setOpening] = useState(initial ? String(initial.openingBalance || '') : '');
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const perm = initial ? 'suppliers.manage' : 'suppliers.add';
    if (!(await authController.requirePermission(perm, initial ? 'changing a supplier' : 'adding a supplier'))) return;
    const input = { name, phone, note, openingBalance: opening === '' ? 0 : parseFloat(opening) };
    const r = initial ? updateSupplier(initial.id, input) : addSupplier(input);
    if (!r.ok) return setError(r.error);
    onClose(r.value);
  };
  return (
    <Modal title={initial ? 'Edit supplier' : 'Add supplier'} onClose={() => onClose(null)}>
      <form onSubmit={submit} className="p-4 space-y-3 text-xs">
        <label className="block"><span className="block font-semibold mb-1">Name</span><input value={name} onChange={(e) => setName(e.target.value)} className={field} placeholder="e.g. Salim Chicken Centre" /></label>
        <label className="block"><span className="block font-semibold mb-1">Phone (optional)</span><input value={phone} inputMode="tel" onChange={(e) => setPhone(e.target.value)} className={field} /></label>
        <label className="block"><span className="block font-semibold mb-1">Note (optional)</span><input value={note} onChange={(e) => setNote(e.target.value)} className={field} /></label>
        <label className="block"><span className="block font-semibold mb-1">Already owed to them (₹, optional)</span><input type="number" step="any" min="0" value={opening} onChange={(e) => setOpening(e.target.value)} className={field} placeholder="0" /></label>
        <ErrorLine text={error} />
        <div className="pt-1 flex gap-2">
          <button type="button" onClick={() => onClose(null)} className="flex-1 py-2.5 rounded-xl border border-[#E2E4E8] font-semibold text-[#6B6B75]">Cancel</button>
          <button type="submit" className="flex-1 py-2.5 rounded-xl bg-[#1E1E24] text-white font-bold">Save</button>
        </div>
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
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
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
    <Modal title={initial ? 'Edit payment' : 'Record payment'} onClose={() => onClose(false)}>
      <form onSubmit={submit} className="p-4 space-y-3 text-xs">
        <label className="block"><span className="block font-semibold mb-1">Amount (₹)</span><input type="number" step="any" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} className={field} /></label>
        <label className="block"><span className="block font-semibold mb-1">Date</span><input type="date" max={today()} value={dateKey} onChange={(e) => setDateKey(e.target.value)} className={field} /></label>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setMethod('CASH')} className={toggle(method === 'CASH')}>Cash</button>
          <button type="button" onClick={() => setMethod('UPI')} className={toggle(method === 'UPI')}>UPI</button>
        </div>
        <label className="block"><span className="block font-semibold mb-1">Note (optional)</span><input value={note} onChange={(e) => setNote(e.target.value)} className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs" /></label>
        <ErrorLine text={error} />
        <div className="pt-1 flex gap-2">
          <button type="button" onClick={() => onClose(false)} className="flex-1 py-2.5 rounded-xl border border-[#E2E4E8] font-semibold text-[#6B6B75]">Cancel</button>
          <button type="submit" className="flex-1 py-2.5 rounded-xl bg-[#1E1E24] text-white font-bold">Save</button>
        </div>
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
    <Modal title={`Credit purchase: ${itemName}`} onClose={() => onClose(null)}>
      <div className="p-4 space-y-3 text-xs">
        <p className="text-[#6B6B75]">Who gave this on credit? It is added to what you owe them.</p>
        <div className="flex flex-wrap gap-2">
          {list.map((s) => (
            <button key={s.id} type="button" onClick={() => setSelected(s.id)} className={`px-3 py-2 rounded-xl font-bold border ${s.id === selected ? 'bg-[#1E1E24] text-white border-[#1E1E24]' : 'bg-[#F8F9FA] text-[#1E1E24] border-[#E2E4E8]'}`}>
              {s.name}
            </button>
          ))}
          <button type="button" onClick={() => setAdding(true)} className="px-3 py-2 rounded-xl font-bold border border-dashed border-[#E2E4E8] text-[#FF6B35]">+ New supplier</button>
        </div>
        <div className="pt-1 flex gap-2">
          <button type="button" onClick={() => onClose(null)} className="flex-1 py-2.5 rounded-xl border border-[#E2E4E8] font-semibold text-[#6B6B75]">Cancel</button>
          <button type="button" disabled={!selected} onClick={() => selected && onClose(selected)} className="flex-1 py-2.5 rounded-xl bg-[#1E1E24] text-white font-bold disabled:opacity-50">Mark as credit</button>
        </div>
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
        ...creditPurchases().filter((c) => c.supplierId === open.supplier.id).map((c) => ({ key: `c_${c.dateKey}_${c.itemId}`, date: c.dateKey, label: `${c.itemName} ${c.qty} × ₹${formatPrice(c.rate)}`, amount: c.amount, payment: null as SupplierPayment | null })),
        ...loadSupplierPayments().filter((p) => p.supplierId === open.supplier.id).map((p) => ({ key: p.id, date: p.dateKey, label: `Paid · ${p.method}${p.note ? ` · ${p.note}` : ''}`, amount: -p.amount, payment: p }))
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
    <div className="space-y-3">
      <div className="bg-white rounded-2xl border border-[#E2E4E8] p-4 shadow-xs space-y-3">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#6B6B75]">You owe suppliers</span>
          <div className="text-xl font-extrabold text-[#1E1E24]">₹{formatPrice(totalOwed)}</div>
        </div>
        {unassignedCredit > 0 && (
          <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2">₹{formatPrice(unassignedCredit)} of credit purchases have no supplier. Tap their "Credit" chip in the daily ledger to choose one.</p>
        )}
        <button type="button" onClick={() => setForm({ kind: 'supplier', s: null })} className="w-full bg-[#1E1E24] text-white font-semibold py-2.5 px-4 rounded-xl text-xs flex items-center justify-center gap-1.5">
          <Plus className="w-3.5 h-3.5" /> Add supplier
        </button>
      </div>

      <div className="bg-white rounded-2xl border border-[#E2E4E8] shadow-xs divide-y divide-[#E2E4E8]/70">
        {visibleRows.length === 0 ? (
          <div className="p-4 text-xs text-[#6B6B75] text-center">No suppliers yet.</div>
        ) : (
          visibleRows.map((r) => (
            <button key={r.supplier.id} type="button" onClick={() => setOpenId(r.supplier.id)} className="w-full p-3 flex items-center justify-between gap-2 text-left text-xs">
              <div className="min-w-0">
                <div className="font-bold text-[#1E1E24] truncate">{r.supplier.name}{!r.supplier.isActive && <span className="ml-1.5 text-[10px] text-[#6B6B75]">(inactive)</span>}</div>
                <div className="text-[10px] text-[#6B6B75] truncate">Credit ₹{formatPrice(r.credit)} · Paid ₹{formatPrice(r.paid)}{r.opening ? ` · Opening ₹${formatPrice(r.opening)}` : ''}</div>
              </div>
              <span className={`font-extrabold shrink-0 ${r.balance > 0 ? 'text-red-600' : 'text-emerald-700'}`}>₹{formatPrice(r.balance)}</span>
            </button>
          ))
        )}
      </div>

      {open && !form && (
        <Modal title={open.supplier.name} onClose={() => setOpenId(null)}>
          <div className="p-4 space-y-3 text-xs">
            <div className="grid grid-cols-3 gap-2">
              <div className="bg-[#F8F9FA] rounded-xl p-2"><span className="text-[#6B6B75] block">Credit</span><span className="font-bold">₹{formatPrice(open.credit + open.opening)}</span></div>
              <div className="bg-[#F8F9FA] rounded-xl p-2"><span className="text-[#6B6B75] block">Paid</span><span className="font-bold">₹{formatPrice(open.paid)}</span></div>
              <div className="bg-[#F8F9FA] rounded-xl p-2"><span className="text-[#6B6B75] block">You owe</span><span className="font-bold">₹{formatPrice(open.balance)}</span></div>
            </div>
            {open.supplier.phone && <p className="text-[#6B6B75]">📞 {open.supplier.phone}</p>}
            <button type="button" onClick={() => setForm({ kind: 'payment', supplierId: open.supplier.id, p: null })} className="w-full bg-emerald-600 text-white font-bold py-2.5 rounded-xl">Record payment</button>
            <div className="border border-[#E2E4E8] rounded-xl divide-y divide-[#E2E4E8]/70 max-h-60 overflow-y-auto">
              {open.opening > 0 && <div className="px-2.5 py-1.5 flex justify-between"><span>Opening balance</span><span className="font-bold">₹{formatPrice(open.opening)}</span></div>}
              {history.length === 0 && <div className="px-2.5 py-2 text-[#6B6B75]">No purchases or payments yet.</div>}
              {history.map((h) => (
                <div key={h.key} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                  <div className="min-w-0"><div className="font-bold truncate">{h.label}</div><div className="text-[10px] text-[#6B6B75]">{h.date}</div></div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className={`font-extrabold ${h.amount < 0 ? 'text-emerald-700' : ''}`}>{h.amount < 0 ? '−' : ''}₹{formatPrice(Math.abs(h.amount))}</span>
                    {isAdmin && h.payment && (
                      <>
                        <button type="button" onClick={() => setForm({ kind: 'payment', supplierId: open.supplier.id, p: h.payment })} className="p-1 text-[#6B6B75]"><Pencil className="w-3.5 h-3.5" /></button>
                        <button type="button" onClick={() => removePayment(h.payment!)} className="p-1 text-red-500"><Trash2 className="w-3.5 h-3.5" /></button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
            {isAdmin && (
              <div className="flex gap-2">
                <button type="button" onClick={() => setForm({ kind: 'supplier', s: open.supplier })} className="flex-1 py-2 rounded-xl border border-[#E2E4E8] font-semibold">Edit supplier</button>
                <button type="button" onClick={() => remove(open.supplier)} className="flex-1 py-2 rounded-xl border border-red-200 text-red-600 font-semibold">Remove</button>
              </div>
            )}
          </div>
        </Modal>
      )}

      {form?.kind === 'supplier' && (
        <SupplierForm initial={form.s} onClose={(saved) => { setForm(null); if (saved) refresh(); }} />
      )}
      {form?.kind === 'payment' && (
        <PaymentForm supplierId={form.supplierId} initial={form.p} onClose={(saved) => { setForm(null); if (saved) refresh(); }} />
      )}
    </div>
  );
};
