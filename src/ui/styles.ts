/**
 * Class builders for the MEZBAAN component kit (Phase 6a).
 *
 * Kept free of React and of npm packages so `node --test` can check them
 * (touch-target sizes, tabular numbers, focus rings). Every class string is
 * written out in full so Tailwind can find it when scanning the source.
 *
 * Colour utilities (`bg-surface`, `text-ink`, `border-line`, ...) come from
 * the tokens in `src/index.css` and switch automatically in dark mode.
 */

/** Joins class names, skipping empty values. */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/** Shared keyboard focus ring: visible for keyboard users, hidden on tap. */
export const FOCUS_RING =
  'outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-canvas';

/** Press feedback for anything tappable. Skipped when the phone asks for reduced motion. */
export const PRESS = 'transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100';

// ---------------------------------------------------------------- Button

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'inverse';
export type ButtonSize = 'md' | 'lg' | 'xl' | 'icon';

const BUTTON_BASE =
  'relative inline-flex min-w-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-control font-semibold [&>svg]:shrink-0 ' +
  'disabled:pointer-events-none disabled:opacity-50 aria-busy:cursor-progress';

export const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-brand-fill text-on-brand hover:bg-brand-fill-pressed active:bg-brand-fill-pressed',
  secondary: 'border border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-2 active:bg-surface-2',
  ghost: 'bg-transparent text-ink hover:bg-surface-2 active:bg-surface-2',
  danger: 'bg-danger-fill text-white hover:opacity-90 active:opacity-90',
  /** Slate in light mode, near-white in dark mode. For strong non-brand actions. */
  inverse: 'bg-ink text-surface hover:opacity-90 active:opacity-90',
};

/**
 * Heights in px are part of the class (`min-h-[44px]`) so the touch-target
 * test can read them. 44 px is the smallest size; `xl` is for Pay/Charge.
 */
export const BUTTON_SIZES: Record<ButtonSize, string> = {
  md: 'min-h-[44px] px-4 text-sm',
  lg: 'min-h-[52px] px-5 text-[15px]',
  xl: 'min-h-[60px] px-6 text-base',
  icon: 'min-h-[44px] min-w-[44px] p-0',
};

export function buttonClass(opts: { variant?: ButtonVariant; size?: ButtonSize; fullWidth?: boolean } = {}): string {
  const { variant = 'primary', size = 'md', fullWidth = false } = opts;
  return cx(BUTTON_BASE, FOCUS_RING, PRESS, BUTTON_VARIANTS[variant], BUTTON_SIZES[size], fullWidth && 'w-full');
}

// ---------------------------------------------------------------- Card

export type CardPadding = 'none' | 'sm' | 'md' | 'lg';

export const CARD_PADDING: Record<CardPadding, string> = {
  none: '',
  sm: 'p-3',
  md: 'p-4',
  lg: 'p-5 sm:p-6',
};

export function cardClass(opts: { padding?: CardPadding; interactive?: boolean } = {}): string {
  const { padding = 'md', interactive = false } = opts;
  return cx(
    'rounded-card border border-line bg-surface text-ink',
    CARD_PADDING[padding],
    interactive && cx('block w-full text-left hover:border-line-strong', FOCUS_RING, PRESS),
  );
}

// ---------------------------------------------------------------- Input

export function inputClass(opts: { invalid?: boolean; numeric?: boolean; hasPrefix?: boolean; hasSuffix?: boolean } = {}): string {
  const { invalid = false, numeric = false, hasPrefix = false, hasSuffix = false } = opts;
  return cx(
    'ui-field block w-full min-h-[44px] rounded-control border bg-surface px-3 text-[15px] text-ink',
    'placeholder:text-faint transition-colors duration-150 motion-reduce:transition-none',
    'outline-none focus:border-brand focus:ring-2 focus:ring-brand/25',
    'disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-muted',
    invalid ? 'border-danger focus:border-danger focus:ring-danger/25' : 'border-line hover:border-line-strong',
    numeric && 'tabular-nums',
    hasPrefix && 'pl-9',
    hasSuffix && 'pr-12',
  );
}

// ---------------------------------------------------------------- Badge

export type BadgeTone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info';
export type BadgeSize = 'sm' | 'md';

export const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'bg-surface-2 text-muted border-line',
  brand: 'bg-brand-soft text-brand-text border-brand/20',
  success: 'bg-success-soft text-success border-success/20',
  warning: 'bg-warning-soft text-warning border-warning/20',
  danger: 'bg-danger-soft text-danger border-danger/20',
  info: 'bg-info-soft text-info border-info/20',
};

export const BADGE_DOTS: Record<BadgeTone, string> = {
  neutral: 'bg-muted',
  brand: 'bg-brand',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
};

export const BADGE_SIZES: Record<BadgeSize, string> = {
  sm: 'h-5 px-2 text-[11px]',
  md: 'h-6 px-2.5 text-xs',
};

export function badgeClass(opts: { tone?: BadgeTone; size?: BadgeSize } = {}): string {
  const { tone = 'neutral', size = 'md' } = opts;
  return cx(
    'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border font-semibold tabular-nums',
    BADGE_TONES[tone],
    BADGE_SIZES[size],
  );
}

// ---------------------------------------------------------------- Modal

/**
 * Above older screens' popups (z-50, e.g. the receipt) but BELOW the PIN
 * lock screen (z-60) and the PIN approval dialog (z-70): a sheet that asks
 * for an Admin PIN (sale after closing, refund) must not cover that dialog.
 */
export const MODAL_LAYER = 'z-[55]';

export type ModalSize = 'sm' | 'md' | 'lg';

export const MODAL_SIZES: Record<ModalSize, string> = {
  sm: 'sm:max-w-sm',
  md: 'sm:max-w-lg',
  lg: 'sm:max-w-2xl',
};

/** Bottom sheet on phones, centred dialog from the `sm` breakpoint up. */
export function modalPanelClass(size: ModalSize = 'md'): string {
  return cx(
    'ui-sheet relative flex w-full max-h-[92dvh] flex-col overflow-hidden border border-line bg-surface text-ink shadow-pop',
    'rounded-t-card sm:rounded-card',
    MODAL_SIZES[size],
  );
}

// ---------------------------------------------------------------- Chip

/**
 * Pill toggle for filters and choices (categories, discount %, payment
 * mode). Selected = slate fill (inverts in dark mode), like Square's chips.
 */
export function chipClass(opts: { selected?: boolean; block?: boolean } = {}): string {
  const { selected = false, block = false } = opts;
  return cx(
    'inline-flex min-h-[44px] shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-full border px-4 text-sm font-semibold',
    FOCUS_RING,
    PRESS,
    'disabled:pointer-events-none disabled:opacity-50',
    selected ? 'border-ink bg-ink text-surface' : 'border-line bg-surface text-muted hover:border-line-strong hover:text-ink',
    block && 'w-full rounded-control',
  );
}

// ---------------------------------------------------------------- Switch

/** 44px tap area around a 24px track. */
export const SWITCH_HIT = 'relative inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full disabled:opacity-50';

export function switchTrackClass(checked: boolean): string {
  return cx(
    'relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-150 motion-reduce:transition-none',
    checked ? 'bg-success' : 'bg-line-strong',
  );
}

export function switchThumbClass(checked: boolean): string {
  return cx(
    'inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-150 motion-reduce:transition-none',
    checked ? 'translate-x-[22px]' : 'translate-x-0.5',
  );
}
