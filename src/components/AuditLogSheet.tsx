// Phase 6g: read-only Audit Log viewer (Settings → Audit log).
import { useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ScrollText, Search } from 'lucide-react';
import { loadAuditLog, type AuditEntry } from '../audit/audit';
import { GROUP_LABEL, actionLabel, detailLines, filterAudit, isAlert, missingSeqs, type AuditGroup } from '../audit/auditView';
import { formatPrice } from '../utils/format';
import { Badge, Button, Chip, EmptyState, Input, Modal, cn } from '../ui';
import { FOCUS_RING } from '../ui/styles';

const PAGE = 50;

function when(ts: number): string {
  return new Date(ts).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function AuditLogSheet({ onClose }: { onClose: () => void }) {
  const [entries] = useState<AuditEntry[]>(() => loadAuditLog());
  const [group, setGroup] = useState<AuditGroup>('ALL');
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [openSeq, setOpenSeq] = useState<number | null>(null);
  const list = useMemo(() => filterAudit(entries, group, query), [entries, group, query]);
  const gaps = useMemo(() => missingSeqs(entries), [entries]);

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title="Audit log"
      description={`${entries.length} entries. Every money change, delete, restore, setting change and sign-in, with who and when. Entries cannot be edited or deleted.`}
    >
      <div className="space-y-3">
        {gaps.count > 0 && (
          <p role="alert" className="flex gap-2 rounded-control border border-warning/25 bg-warning-soft px-3 py-2 text-[13px] text-ink">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            <span>
              {gaps.count} {gaps.count === 1 ? 'entry is' : 'entries are'} missing (from no. {gaps.first}). This can happen after restoring an older backup.
            </span>
          </p>
        )}
        <Input
          type="text"
          inputMode="search"
          aria-label="Search the audit log"
          placeholder="Search: bill number, name, staff…"
          prefix={<Search />}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setShown(PAGE);
          }}
          wrapperClassName="space-y-0"
        />
        <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1" role="group" aria-label="Kind">
          {(Object.keys(GROUP_LABEL) as AuditGroup[]).map((g) => (
            <Chip
              key={g}
              selected={group === g}
              onClick={() => {
                setGroup(g);
                setShown(PAGE);
              }}
            >
              {GROUP_LABEL[g]}
            </Chip>
          ))}
        </div>

        {list.length === 0 ? (
          <EmptyState icon={<ScrollText />} title="Nothing here" description={entries.length ? 'No entry matches this search.' : 'Actions will be recorded here.'} />
        ) : (
          <ul className="divide-y divide-line rounded-control border border-line">
            {list.slice(0, shown).map((e) => {
              const open = openSeq === e.seq;
              const lines = detailLines(e.details);
              return (
                <li key={`${e.seq}-${e.ts}`}>
                  <button
                    type="button"
                    aria-expanded={lines.length ? open : undefined}
                    onClick={() => lines.length && setOpenSeq(open ? null : e.seq)}
                    className={cn('flex min-h-[56px] w-full items-center gap-3 px-3 py-2 text-left', FOCUS_RING, lines.length && 'hover:bg-surface-2')}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className={cn('text-[13px] font-semibold', isAlert(e.action) ? 'text-danger' : 'text-ink')}>{actionLabel(e.action)}</span>
                        {e.target && <span className="truncate text-[13px] text-ink">{e.target}</span>}
                      </p>
                      <p className="text-[12px] text-muted tabular-nums">
                        No. {e.seq} · {when(e.ts)} · {e.actorName}
                      </p>
                    </div>
                    {typeof e.amount === 'number' && (
                      <Badge tone={isAlert(e.action) ? 'danger' : 'neutral'} size="sm">
                        ₹{formatPrice(e.amount)}
                      </Badge>
                    )}
                    {lines.length > 0 && <ChevronDown className={cn('h-4 w-4 shrink-0 text-faint transition-transform', open && 'rotate-180')} aria-hidden="true" />}
                  </button>
                  {open && (
                    <dl className="space-y-0.5 border-t border-line bg-surface-2 px-3 py-2 text-[12px]">
                      {lines.map((l, i) => (
                        <div key={i} className="break-words font-mono-thermal text-muted">
                          {l}
                        </div>
                      ))}
                      <div className="pt-1 text-faint">Code: {e.action}</div>
                    </dl>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {list.length > shown && (
          <Button variant="secondary" fullWidth onClick={() => setShown((n) => n + PAGE)}>
            Show {Math.min(PAGE, list.length - shown)} more of {list.length - shown}
          </Button>
        )}
      </div>
    </Modal>
  );
}
