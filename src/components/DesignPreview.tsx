import { useState, type ReactNode } from 'react';
import { IndianRupee, Inbox, Plus, Printer, ReceiptText, Search } from 'lucide-react';
import { Badge, Button, Card, CardButton, CardHeader, EmptyState, Input, Modal } from '../ui';
import { formatPrice } from '../utils/format';

/**
 * Phase 6a review aid: shows every kit component in the current theme so the
 * owner can check sizes, colours and dark mode on the phone before screens
 * are rebuilt. Opened from Settings; touches no data.
 */
export function DesignPreview({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [innerOpen, setInnerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [amount, setAmount] = useState('250');
  const amountError = amount.trim() !== '' && !/^\d+(\.\d{1,2})?$/.test(amount.trim()) ? 'Enter an amount like 250 or 99.50' : undefined;

  const fakeSave = () => {
    setSaving(true);
    window.setTimeout(() => setSaving(false), 1200);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Design system preview"
      description="Phase 6a building blocks. Switch Dark Mode in Settings and open this again to compare. Nothing here saves data."
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close preview
        </Button>
      }
    >
      <div className="space-y-6">
        <Section title="Buttons">
          <div className="flex flex-wrap gap-2">
            <Button leftIcon={<Plus className="h-4 w-4" />}>Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="inverse">Inverse</Button>
            <Button variant="danger">Delete</Button>
            <Button variant="secondary" size="icon" aria-label="Print">
              <Printer className="h-5 w-5" />
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="lg" loading={saving} onClick={fakeSave}>
              {saving ? 'Saving' : 'Tap to see loading'}
            </Button>
            <Button size="lg" disabled>
              Disabled
            </Button>
          </div>
          <Button size="xl" fullWidth>
            <span>Charge</span>
            <span className="tabular-nums">₹{formatPrice(1240)}</span>
          </Button>
        </Section>

        <Section title="Badges">
          <div className="flex flex-wrap gap-2">
            <Badge>Neutral</Badge>
            <Badge tone="brand">Khata</Badge>
            <Badge tone="success" dot>
              Paid
            </Badge>
            <Badge tone="warning" dot>
              Low stock
            </Badge>
            <Badge tone="danger" dot>
              Due ₹{formatPrice(380)}
            </Badge>
            <Badge tone="info">UPI</Badge>
            <Badge tone="neutral" size="sm">
              After close
            </Badge>
          </div>
        </Section>

        <Section title="Cards">
          <div className="grid gap-3 sm:grid-cols-2">
            <Card>
              <CardHeader
                icon={<IndianRupee />}
                title="Today's sales"
                subtitle="Cash, UPI and khata"
                action={<Badge tone="success">+12%</Badge>}
              />
              <p className="mt-4 text-2xl font-bold tabular-nums text-ink">₹{formatPrice(18450)}</p>
              <p className="text-[13px] text-muted tabular-nums">42 bills</p>
            </Card>
            <CardButton onClick={() => setInnerOpen(true)}>
              <CardHeader icon={<ReceiptText />} title="Tappable card" subtitle="Opens a bottom sheet" />
            </CardButton>
          </div>
        </Section>

        <Section title="Fields">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Search menu" placeholder="Biryani, tea..." prefix={<Search />} />
            <Input
              label="Amount"
              numeric
              prefix="₹"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              hint="Type letters to see the error state"
              error={amountError}
            />
            <Input label="Quantity" numeric suffix="kg" placeholder="0" />
            <Input label="Disabled" disabled value="Read only" readOnly />
          </div>
        </Section>

        <Section title="Empty state">
          <Card padding="none">
            <EmptyState
              icon={<Inbox />}
              title="No expenses today"
              description="Add rent, gas or other spending so profit stays correct."
              action={<Button leftIcon={<Plus className="h-4 w-4" />}>Add expense</Button>}
            />
          </Card>
        </Section>
      </div>

      <Modal
        open={innerOpen}
        onClose={() => setInnerOpen(false)}
        size="sm"
        title="Bottom sheet"
        description="On phones this slides up from the bottom; on tablets it is centred."
        footer={
          <>
            <Button variant="secondary" onClick={() => setInnerOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => setInnerOpen(false)}>Confirm</Button>
          </>
        }
      >
        <p className="text-sm text-muted">Back/Escape, the X and tapping outside all close it.</p>
      </Modal>
    </Modal>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-[12px] font-semibold uppercase tracking-wide text-muted">{title}</h3>
      {children}
    </section>
  );
}
