# Project Rules

## Phase 6: UI/UX redesign (the old Master Version UI lock is lifted)

The owner lifted the Master Version UI lock at the start of Phase 6. Screens
may now be redesigned, under these rules.

### How the redesign is done
- One screen per PR. Done (6a–6g): design system, Billing + Home Dashboard,
  Sales (refunds, expenses, closing), Khata, Purchase & Stock, Staff,
  Settings & Audit Log.
- 6h polished the last four (Menu, receipt & printer windows, AI assistant,
  PIN screens). Every screen now uses the kit. Only `ReceiptView` (the
  printed receipt) and `FoodItemImage` (food photos) keep their own fixed
  styling, as listed below.
- A redesign changes how a screen looks, never what it does. Every existing
  feature, button, permission check and data flow must still work.
- No new npm dependencies. Use what is already in `package.json`.
- Keep Android and offline support. Nothing may load from the internet to
  render (fonts are bundled in `public/fonts`).
- Unchanged screens keep their current look until their own PR.

### Design system (`src/ui`, tokens in `src/index.css` and `src/ui/tokens.ts`)
- Build screens from the kit: `Button`, `Card`/`CardButton`/`CardHeader`,
  `Input`, `Badge`, `Chip`, `Switch`, `Modal`, `EmptyState` (import from
  `src/ui`). Native `<select>` uses `inputClass()`.
- Sheets (`Modal`) sit above old popups (z-50) and below the PIN screens
  (z-60/70); a test checks this.
- Colours come from tokens only: `bg-canvas`, `bg-surface`, `bg-surface-2`,
  `border-line`, `text-ink`, `text-muted`, `text-faint`, `brand`,
  `bg-brand-fill` (filled buttons), `text-brand-text`, `bg-brand-soft`, and
  `success`/`warning`/`danger`/`info` with their `-soft` backgrounds. No raw
  hex colours in redesigned code; dark mode then works with no extra rules.
- Brand: `#FF6B35` stays the signature accent (icons, focus rings, active
  tabs, tints). Filled buttons use the deeper `brand-fill` so white labels
  stay readable (4.5:1 or more).
- Every ₹ amount, quantity and total uses `tabular-nums`.
- Touch targets are at least 44px (`min-h-[44px]`). Pay/Charge uses the `xl`
  button size.
- Cards: 16px corners (`rounded-card`), 1px border, no drop shadow. Controls:
  12px corners (`rounded-control`). Badges are pills. Only floating layers
  (sheets, menus) use `shadow-pop`.
- `tests/designSystem.test.ts` checks token sync, contrast, touch sizes and
  offline fonts. Add to it when adding tokens or components.

### Still fixed unless the owner asks
- Printed receipt layout and content (`ReceiptView`, print stylesheet,
  Bluetooth ESC/POS output). The on-screen frame around it may change.
- Food images and their mappings.
- Lucide is the only icon set.

## Data safety (always)
- Never reset, wipe or re-seed stored data. Explain any data migration to the
  owner before it ships.
- All storage goes through `src/data/persistence.ts` (a test enforces this).
- Every change ships with tests (`npm test`).
