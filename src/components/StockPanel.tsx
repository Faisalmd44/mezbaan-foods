// Phase 5: raw-material stock (Purchase → Stock) and ingredient links.
// Phase 6e: rebuilt with the kit; same rules and permissions.
import React, { useMemo, useState } from 'react';
import { AlertTriangle, Package } from 'lucide-react';
import { formatPrice } from '../utils/format';
import { authController } from '../auth/authController';
import { allowChangeOn, todayKey } from '../closing/guards';
import { loadPurchaseCatalog } from '../utils/dailyPurchase';
import type { RecipeRawUnitItem } from '../utils/recipeCosting';
import {
  BASE_UNITS, itemHistory, linkRawUnit, recordAdjustment, recordCount, recordWastage, setItemStockSetup, stockLevels,
  type BaseUnit, type StockLine
} from '../inventory/inventory';
import { Badge, Button, Card, Chip, EmptyState, Input, Modal, cn } from '../ui';
import { FOCUS_RING, inputClass } from '../ui/styles';

const fmtQty = (n: number | null | undefined, unit?: string) => (n === null || n === undefined ? '—' : `${Math.round(n * 1000) / 1000} ${unit ?? ''}`.trim());

const ErrorLine = ({ text }: { text: string | null }) =>
  text ? (
    <p role="alert" className="rounded-control border border-danger/25 bg-danger-soft px-3 py-2 text-[13px] font-medium text-danger">
      {text}
    </p>
  ) : null;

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
    <Modal
      open
      size="sm"
      onClose={() => onClose(false)}
      title={`Stock for ${ru.name}`}
      description={`Every sale using 1 × "${ru.unit}" of ${ru.name} takes this much out of stock.`}
      footer={
        <>
          {ru.stockItemId && (
            <Button variant="secondary" className="text-danger" onClick={() => save(true)}>
              Unlink
            </Button>
          )}
          <Button size="lg" onClick={() => save()}>
            Save link
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="link-item" className="block text-[13px] font-medium text-ink">
            Purchase item
          </label>
          <select id="link-item" value={itemId} onChange={(e) => setItemId(e.target.value)} className={inputClass()}>
            <option value="">Choose…</option>
            {catalog.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.baseUnit ? ` (${c.baseUnit})` : ''}
              </option>
            ))}
          </select>
        </div>
        <Input
          label={`Used per 1 ${ru.unit}${item?.baseUnit ? ` (in ${item.baseUnit})` : ''}`}
          numeric
          type="number"
          step="any"
          min="0"
          value={qty}
          onChange={(e) => setQty(e.target.value)}
          placeholder={item?.baseUnit === 'kg' ? 'e.g. 0.1' : 'e.g. 1'}
          suffix={item?.baseUnit}
        />
        {item && !item.baseUnit && (
          <p className="rounded-control border border-warning/25 bg-warning-soft px-3 py-2 text-[13px] text-ink">
            Set this item's unit and pack size in Stock first.
          </p>
        )}
        <ErrorLine text={error} />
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

  const u = item.baseUnit;
  return (
    <Modal open size="md" onClose={() => onClose(false)} title={item.name} description={item.unitHint ? `Bought as ${item.unitHint}` : undefined}>
      <div className="space-y-5">
        {line.tracked && (
          <dl className="grid grid-cols-3 gap-2">
            <div className="rounded-control bg-surface-2 px-3 py-2">
              <dt className="text-[12px] text-muted">In stock</dt>
              <dd className={cn('text-sm font-semibold tabular-nums', line.low ? 'text-danger' : 'text-ink')}>{line.stock === null ? 'Not counted' : fmtQty(line.stock, u)}</dd>
            </div>
            <div className="rounded-control bg-surface-2 px-3 py-2">
              <dt className="text-[12px] text-muted">Used 7 days</dt>
              <dd className="text-sm font-semibold tabular-nums text-ink">{fmtQty(line.use7, u)}</dd>
            </div>
            <div className="rounded-control bg-surface-2 px-3 py-2">
              <dt className="text-[12px] text-muted">Order now</dt>
              <dd className="text-sm font-semibold tabular-nums text-ink">{line.suggestedPacks ? `${line.suggestedPacks} × ${item.unitHint}` : '—'}</dd>
            </div>
          </dl>
        )}

        {line.tracked && (
          <section className="space-y-3">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Stock action">
              <Chip selected={action === 'waste'} onClick={() => setAction('waste')}>
                Wastage
              </Chip>
              {isAdmin && (
                <Chip selected={action === 'count'} onClick={() => setAction('count')}>
                  {line.stock === null ? 'Opening count' : 'Count'}
                </Chip>
              )}
              {isAdmin && line.stock !== null && (
                <Chip selected={action === 'adjust'} onClick={() => setAction('adjust')}>
                  Adjust
                </Chip>
              )}
            </div>
            {action && (
              <div className="space-y-3 rounded-card border border-line p-4">
                <Input
                  label={action === 'count' ? 'On the shelf now' : action === 'waste' ? 'Wasted' : 'Change (+ or −)'}
                  numeric
                  type="number"
                  step="any"
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  suffix={u}
                  className="text-lg font-bold"
                />
                <Input
                  label={action === 'count' ? 'Note (optional)' : 'Reason (required)'}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={action === 'waste' ? 'e.g. spoiled' : action === 'adjust' ? 'e.g. found extra pack' : ''}
                  hint={action === 'count' ? "Count after today's purchases are entered: purchases dated today are taken as already on the shelf." : undefined}
                />
                <Button fullWidth onClick={saveAction}>
                  Save {action === 'waste' ? 'wastage' : action === 'count' ? 'count' : 'adjustment'}
                </Button>
              </div>
            )}
          </section>
        )}

        {isAdmin && (
          <section className="space-y-3 rounded-card border border-line p-4">
            <h3 className="text-[15px] font-semibold text-ink">Setup</h3>
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1.5">
                <label htmlFor="stock-unit" className="block text-[13px] font-medium text-ink">
                  Unit
                </label>
                <select id="stock-unit" value={unit} onChange={(e) => setUnit(e.target.value as BaseUnit)} className={inputClass()}>
                  {BASE_UNITS.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
              <Input label={`Per ${item.unitHint || 'pack'}`} numeric type="number" step="any" min="0" value={pack} onChange={(e) => setPack(e.target.value)} placeholder="e.g. 6" />
              <Input label="Reorder at" numeric type="number" step="any" min="0" value={reorder} onChange={(e) => setReorder(e.target.value)} placeholder="0" />
            </div>
            <Button variant="secondary" fullWidth onClick={saveSetup}>
              Save setup
            </Button>
          </section>
        )}

        <ErrorLine text={error} />

        {history.length > 0 && (
          <section>
            <h3 className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-muted">Last 30 days</h3>
            <ul className="max-h-60 divide-y divide-line overflow-y-auto rounded-control border border-line">
              {history.map((h, i) => (
                <li key={i} className="flex items-center justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium text-ink">{h.label}</p>
                    <p className="text-[12px] text-muted tabular-nums">{h.dateKey}</p>
                  </div>
                  <span
                    className={cn(
                      'shrink-0 text-[13px] font-semibold tabular-nums',
                      h.kind === 'count' ? 'text-ink' : (h.qty ?? 0) < 0 ? 'text-danger' : 'text-success'
                    )}
                  >
                    {h.kind === 'count' ? '= ' : (h.qty ?? 0) > 0 ? '+' : ''}
                    {fmtQty(h.qty, u)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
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
  const trackedCount = data.lines.filter((l) => l.tracked).length;

  return (
    <div className="space-y-4">
      <Card padding="lg" className="space-y-4">
        <dl className="grid grid-cols-2 gap-3">
          <div>
            <dt className="text-[13px] font-medium text-muted">Stock value</dt>
            <dd className="mt-1 text-[24px] font-bold tabular-nums text-ink">₹{formatPrice(data.totalValue)}</dd>
          </div>
          <div>
            <dt className="text-[13px] font-medium text-muted">Low stock</dt>
            <dd className={cn('mt-1 text-[24px] font-bold tabular-nums', data.lowCount ? 'text-danger' : 'text-success')}>{data.lowCount}</dd>
          </div>
        </dl>
        <p className="text-[12px] text-muted">Stock value is at the latest purchase rate, for reference. Profit still uses recipe cost.</p>
        {data.unlinked.length > 0 && (
          <p className="flex gap-2 rounded-control border border-warning/25 bg-warning-soft px-3 py-2 text-[13px] text-ink">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            <span>
              Not taken from stock yet (link them in Unit rates): {data.unlinked.slice(0, 6).map((x) => x.name).join(', ')}
              {data.unlinked.length > 6 ? '…' : ''}
            </span>
          </p>
        )}
      </Card>

      <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1" role="group" aria-label="Show">
        <Chip selected={filter === 'TRACKED'} onClick={() => setFilter('TRACKED')}>
          Tracked <span className="tabular-nums opacity-70">{trackedCount}</span>
        </Chip>
        <Chip selected={filter === 'LOW'} onClick={() => setFilter('LOW')}>
          Low <span className="tabular-nums opacity-70">{data.lowCount}</span>
        </Chip>
        <Chip selected={filter === 'ALL'} onClick={() => setFilter('ALL')}>
          All items <span className="tabular-nums opacity-70">{data.lines.length}</span>
        </Chip>
      </div>

      <Card padding="none">
        {lines.length === 0 ? (
          <EmptyState
            icon={<Package />}
            title={filter === 'TRACKED' ? 'No items set up yet' : 'Nothing here'}
            description={filter === 'TRACKED' ? 'Open "All items", tap an item and set its unit and pack size.' : undefined}
            action={
              filter === 'TRACKED' ? (
                <Button variant="secondary" onClick={() => setFilter('ALL')}>
                  Show all items
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ul className="divide-y divide-line">
            {lines.map((l) => (
              <li key={l.item.id}>
                <button
                  type="button"
                  onClick={() => setOpenId(l.item.id)}
                  className={cn('flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-2', FOCUS_RING, l.low && 'bg-danger-soft/60')}
                >
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold text-ink">{l.item.name}</span>
                      {l.low && (
                        <Badge tone="danger" size="sm">
                          Low
                        </Badge>
                      )}
                    </p>
                    <p className="truncate text-[12px] text-muted tabular-nums">
                      {!l.tracked
                        ? 'Not set up'
                        : l.stock === null
                        ? 'Needs opening count'
                        : `Reorder at ${fmtQty(l.item.reorderLevel ?? 0, l.item.baseUnit)} · used 7d ${fmtQty(l.use7, l.item.baseUnit)}`}
                      {l.suggestedPacks > 0 ? ` · order ${l.suggestedPacks} × ${l.item.unitHint}` : ''}
                    </p>
                  </div>
                  <span className={cn('shrink-0 text-sm font-bold tabular-nums', l.low ? 'text-danger' : 'text-ink')}>
                    {l.tracked && l.stock !== null ? fmtQty(l.stock, l.item.baseUnit) : '—'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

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
