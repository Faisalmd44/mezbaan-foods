// Phase 5: raw-material stock (Purchase → Stock) and ingredient links. Existing card / modal styles.
import React, { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { formatPrice } from '../utils/format';
import { authController } from '../auth/authController';
import { allowChangeOn, todayKey } from '../closing/guards';
import { loadPurchaseCatalog } from '../utils/dailyPurchase';
import type { RecipeRawUnitItem } from '../utils/recipeCosting';
import {
  BASE_UNITS, itemHistory, linkRawUnit, recordAdjustment, recordCount, recordWastage, setItemStockSetup, stockLevels,
  type BaseUnit, type StockLine
} from '../inventory/inventory';

const field = 'w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs font-bold text-[#1E1E24]';
const fmtQty = (n: number | null | undefined, unit?: string) => (n === null || n === undefined ? '—' : `${Math.round(n * 1000) / 1000} ${unit ?? ''}`.trim());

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

/** Link a Recipe Unit Rate (ingredient) to the purchase item it is taken from. */
export function LinkIngredientModal({ ru, onClose }: { ru: RecipeRawUnitItem; onClose: (changed: boolean) => void }) {
  const catalog = loadPurchaseCatalog();
  const [itemId, setItemId] = useState(ru.stockItemId ?? '');
  const [qty, setQty] = useState(ru.stockQty ? String(ru.stockQty) : '');
  const [error, setError] = useState<string | null>(null);
  const item = catalog.find((c) => c.id === itemId);
  const save = async (unlink = false) => {
    if (!(await authController.requirePermission('stock.manage', 'linking an ingredient to stock'))) return;
    const err = unlink ? linkRawUnit(ru.id, null) : linkRawUnit(ru.id, itemId || null, parseFloat(qty));
    if (err) return setError(err);
    onClose(true);
  };
  return (
    <Modal title={`Stock for: ${ru.name}`} onClose={() => onClose(false)}>
      <div className="p-4 space-y-3 text-xs">
        <p className="text-[#6B6B75]">Every sale using 1 × "{ru.unit}" of {ru.name} takes this much out of stock.</p>
        <label className="block">
          <span className="block font-semibold mb-1">Purchase item</span>
          <select value={itemId} onChange={(e) => setItemId(e.target.value)} className={field}>
            <option value="">Choose…</option>
            {catalog.map((c) => <option key={c.id} value={c.id}>{c.name}{c.baseUnit ? ` (${c.baseUnit})` : ''}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="block font-semibold mb-1">Quantity used per 1 {ru.unit} {item?.baseUnit ? `(in ${item.baseUnit})` : ''}</span>
          <input type="number" step="any" min="0" value={qty} onChange={(e) => setQty(e.target.value)} placeholder={item?.baseUnit === 'kg' ? 'e.g. 0.1' : 'e.g. 1'} className={field} />
        </label>
        {item && !item.baseUnit && <p className="text-[11px] text-amber-800">Set this item's unit and pack size in Stock first.</p>}
        <ErrorLine text={error} />
        <div className="pt-1 flex gap-2">
          {ru.stockItemId && <button type="button" onClick={() => save(true)} className="flex-1 py-2.5 rounded-xl border border-red-200 text-red-600 font-semibold">Unlink</button>}
          <button type="button" onClick={() => save()} className="flex-1 py-2.5 rounded-xl bg-[#1E1E24] text-white font-bold">Save link</button>
        </div>
      </div>
    </Modal>
  );
}

function ItemModal({ line, onClose }: { line: StockLine; onClose: (changed: boolean) => void }) {
  const item = line.item;
  const isAdmin = authController.can('stock.manage');
  const [unit, setUnit] = useState<BaseUnit>((item.baseUnit as BaseUnit) ?? 'pc');
  const [pack, setPack] = useState(item.packSize ? String(item.packSize) : '');
  const [reorder, setReorder] = useState(item.reorderLevel ? String(item.reorderLevel) : '');
  const [action, setAction] = useState<'waste' | 'count' | 'adjust' | null>(line.tracked && line.stock === null && isAdmin ? 'count' : null);
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const history = useMemo(() => itemHistory(item.id), [item.id]);

  const saveSetup = async () => {
    if (!(await authController.requirePermission('stock.manage', 'stock setup'))) return;
    const err = setItemStockSetup(item.id, { baseUnit: unit, packSize: parseFloat(pack), reorderLevel: reorder === '' ? 0 : parseFloat(reorder) });
    if (err) return setError(err);
    onClose(true);
  };

  const saveAction = async () => {
    setError(null);
    const perm = action === 'waste' ? 'stock.waste' : 'stock.manage';
    if (!(await authController.requirePermission(perm, action === 'waste' ? 'recording wastage' : 'a stock count or adjustment'))) return;
    if (!(await allowChangeOn(todayKey(), action === 'waste' ? 'wastage' : 'a stock count'))) return;
    const n = parseFloat(qty);
    const r = action === 'waste' ? recordWastage(item.id, n, reason) : action === 'count' ? recordCount(item.id, n, reason) : recordAdjustment(item.id, n, reason);
    if (!r.ok) return setError(r.error);
    onClose(true);
  };

  return (
    <Modal title={item.name} onClose={() => onClose(false)}>
      <div className="p-4 space-y-3 text-xs">
        {line.tracked && (
          <div className="grid grid-cols-3 gap-2">
            <div className="bg-[#F8F9FA] rounded-xl p-2"><span className="text-[#6B6B75] block">In stock</span><span className={`font-bold ${line.low ? 'text-red-600' : ''}`}>{line.stock === null ? 'Not counted' : fmtQty(line.stock, item.baseUnit)}</span></div>
            <div className="bg-[#F8F9FA] rounded-xl p-2"><span className="text-[#6B6B75] block">Used 7 days</span><span className="font-bold">{fmtQty(line.use7, item.baseUnit)}</span></div>
            <div className="bg-[#F8F9FA] rounded-xl p-2"><span className="text-[#6B6B75] block">Order now</span><span className="font-bold">{line.suggestedPacks ? `${line.suggestedPacks} × ${item.unitHint}` : '—'}</span></div>
          </div>
        )}

        {isAdmin && (
          <div className="border border-[#E2E4E8] rounded-xl p-2.5 space-y-2">
            <div className="font-bold">Setup</div>
            <div className="grid grid-cols-3 gap-2">
              <label className="block"><span className="block text-[10px] text-[#6B6B75] mb-0.5">Unit</span>
                <select value={unit} onChange={(e) => setUnit(e.target.value as BaseUnit)} className={field}>{BASE_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}</select>
              </label>
              <label className="block"><span className="block text-[10px] text-[#6B6B75] mb-0.5">Per {item.unitHint || 'pack'}</span>
                <input type="number" step="any" min="0" value={pack} onChange={(e) => setPack(e.target.value)} placeholder="e.g. 6" className={field} />
              </label>
              <label className="block"><span className="block text-[10px] text-[#6B6B75] mb-0.5">Reorder at</span>
                <input type="number" step="any" min="0" value={reorder} onChange={(e) => setReorder(e.target.value)} placeholder="0" className={field} />
              </label>
            </div>
            <button type="button" onClick={saveSetup} className="w-full py-2 rounded-xl border border-[#E2E4E8] font-bold">Save setup</button>
          </div>
        )}

        {line.tracked && (
          <div className="flex gap-2">
            <button type="button" onClick={() => setAction('waste')} className={`flex-1 py-2 rounded-xl border font-bold ${action === 'waste' ? 'bg-[#1E1E24] text-white border-[#1E1E24]' : 'border-[#E2E4E8]'}`}>Wastage</button>
            {isAdmin && <button type="button" onClick={() => setAction('count')} className={`flex-1 py-2 rounded-xl border font-bold ${action === 'count' ? 'bg-[#1E1E24] text-white border-[#1E1E24]' : 'border-[#E2E4E8]'}`}>{line.stock === null ? 'Opening count' : 'Count'}</button>}
            {isAdmin && line.stock !== null && <button type="button" onClick={() => setAction('adjust')} className={`flex-1 py-2 rounded-xl border font-bold ${action === 'adjust' ? 'bg-[#1E1E24] text-white border-[#1E1E24]' : 'border-[#E2E4E8]'}`}>Adjust</button>}
          </div>
        )}
        {action && (
          <div className="space-y-2">
            <input type="number" step="any" value={qty} onChange={(e) => setQty(e.target.value)} className={field}
              placeholder={action === 'count' ? `On the shelf now (${item.baseUnit})` : action === 'waste' ? `Wasted (${item.baseUnit})` : `Change, + or − (${item.baseUnit})`} />
            <input value={reason} onChange={(e) => setReason(e.target.value)} className="w-full px-3 py-2 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs"
              placeholder={action === 'waste' ? 'Reason (required), e.g. spoiled' : action === 'adjust' ? 'Reason (required)' : 'Note (optional)'} />
            {action === 'count' && <p className="text-[10px] text-[#6B6B75]">Count after today's purchases are entered: purchases dated today are taken as already on the shelf.</p>}
            <button type="button" onClick={saveAction} className="w-full py-2.5 rounded-xl bg-[#1E1E24] text-white font-bold">Save</button>
          </div>
        )}
        <ErrorLine text={error} />

        {history.length > 0 && (
          <div className="border border-[#E2E4E8] rounded-xl divide-y divide-[#E2E4E8]/70 max-h-56 overflow-y-auto">
            {history.map((h, i) => (
              <div key={i} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                <div className="min-w-0"><div className="font-bold truncate">{h.label}</div><div className="text-[10px] text-[#6B6B75]">{h.dateKey}</div></div>
                <span className={`font-extrabold shrink-0 ${h.kind === 'count' ? '' : (h.qty ?? 0) < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                  {h.kind === 'count' ? '= ' : (h.qty ?? 0) > 0 ? '+' : ''}{fmtQty(h.qty, item.baseUnit)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}

export const StockPanel: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => {
  const [tick, setTick] = useState(0);
  const [filter, setFilter] = useState<'TRACKED' | 'LOW' | 'ALL'>('TRACKED');
  const [openId, setOpenId] = useState<string | null>(null);
  const data = useMemo(() => stockLevels(), [tick]);
  const lines = data.lines.filter((l) => (filter === 'ALL' ? true : filter === 'LOW' ? l.low : l.tracked));
  const open = data.lines.find((l) => l.item.id === openId);
  const chip = (on: boolean) => `px-2.5 py-1 rounded-lg text-[11px] font-bold ${on ? 'bg-[#1E1E24] text-white' : 'text-[#6B6B75]'}`;

  return (
    <div className="space-y-3">
      <div className="bg-white rounded-2xl border border-[#E2E4E8] p-4 shadow-xs space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <div><span className="text-[11px] font-bold uppercase tracking-wider text-[#6B6B75]">Stock value</span><div className="text-lg font-extrabold text-[#1E1E24]">₹{formatPrice(data.totalValue)}</div></div>
          <div><span className="text-[11px] font-bold uppercase tracking-wider text-[#6B6B75]">Low stock</span><div className={`text-lg font-extrabold ${data.lowCount ? 'text-red-600' : 'text-emerald-700'}`}>{data.lowCount}</div></div>
        </div>
        <p className="text-[10px] text-[#6B6B75]">Stock value is at the latest purchase rate, for reference. Profit still uses recipe cost.</p>
        {data.unlinked.length > 0 && (
          <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2">
            Not taken from stock yet (link them in Recipe Unit Rates): {data.unlinked.slice(0, 6).map((u) => u.name).join(', ')}{data.unlinked.length > 6 ? '…' : ''}
          </p>
        )}
        <div className="flex gap-1 bg-[#F4F5F7] p-1 rounded-xl w-fit">
          <button type="button" onClick={() => setFilter('TRACKED')} className={chip(filter === 'TRACKED')}>Tracked</button>
          <button type="button" onClick={() => setFilter('LOW')} className={chip(filter === 'LOW')}>Low ({data.lowCount})</button>
          <button type="button" onClick={() => setFilter('ALL')} className={chip(filter === 'ALL')}>All items</button>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-[#E2E4E8] shadow-xs divide-y divide-[#E2E4E8]/70">
        {lines.length === 0 ? (
          <div className="p-4 text-xs text-[#6B6B75] text-center">{filter === 'TRACKED' ? 'No items set up yet. Open "All items" and set a unit and pack size.' : 'Nothing here.'}</div>
        ) : (
          lines.map((l) => (
            <button key={l.item.id} type="button" onClick={() => setOpenId(l.item.id)} className={`w-full p-3 flex items-center justify-between gap-2 text-left text-xs ${l.low ? 'bg-red-50' : ''}`}>
              <div className="min-w-0">
                <div className="font-bold text-[#1E1E24] truncate">{l.item.name}</div>
                <div className="text-[10px] text-[#6B6B75] truncate">
                  {!l.tracked ? 'Not set up' : l.stock === null ? 'Needs opening count' : `Reorder at ${fmtQty(l.item.reorderLevel ?? 0, l.item.baseUnit)} · used 7d ${fmtQty(l.use7, l.item.baseUnit)}`}
                  {l.suggestedPacks > 0 ? ` · order ${l.suggestedPacks} × ${l.item.unitHint}` : ''}
                </div>
              </div>
              <span className={`font-extrabold shrink-0 ${l.low ? 'text-red-600' : 'text-[#1E1E24]'}`}>{l.tracked && l.stock !== null ? fmtQty(l.stock, l.item.baseUnit) : '—'}</span>
            </button>
          ))
        )}
      </div>

      {open && (
        <ItemModal
          line={open}
          onClose={(changed) => {
            setOpenId(null);
            if (changed) {
              setTick((t) => t + 1);
              onChanged?.();
            }
          }}
        />
      )}
    </div>
  );
};

/** Low-stock count for the Stock tab badge. */
export function lowStockCount(): number {
  try {
    return stockLevels().lowCount;
  } catch {
    return 0;
  }
}
