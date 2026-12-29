/**
 * MEZBAAN design tokens (Phase 6a).
 *
 * These values are the single source of truth for colours. `src/index.css`
 * declares the same values as CSS variables (`--mz-*`) for light and dark
 * mode, and Tailwind utilities such as `bg-surface`, `text-ink` and
 * `border-line` read those variables. `tests/designSystem.test.ts` fails if
 * the CSS and this file drift apart, or if a text/background pair drops
 * below its contrast target.
 *
 * Brand notes:
 * - `brand` (#FF6B35) is the signature accent: icons, focus rings, active
 *   tabs, selection, tinted backgrounds.
 * - `brandFill` is the background of filled primary buttons. White text on
 *   #FF6B35 is only 2.84:1, too faint for fast counter billing, so filled
 *   buttons use a deeper orange that keeps white labels at 4.5:1 or more.
 * - `brandText` is orange text on a normal surface (links, "View all").
 */

export type ThemeName = 'light' | 'dark';

export interface ThemeColors {
  /** Page background. */
  canvas: string;
  /** Cards, sheets, inputs. */
  surface: string;
  /** Quiet areas inside a card: table headers, segmented controls. */
  surface2: string;
  /** 1px borders and dividers. */
  line: string;
  /** Stronger border: hovered inputs, selected outlines. */
  lineStrong: string;
  /** Main text. */
  ink: string;
  /** Secondary text, labels, hints. */
  muted: string;
  /** Placeholder and disabled text only (not for content). */
  faint: string;
  brand: string;
  brandFill: string;
  brandFillPressed: string;
  brandText: string;
  brandSoft: string;
  onBrand: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerFill: string;
  dangerSoft: string;
  info: string;
  infoSoft: string;
  overlay: string;
}

export const THEMES: Record<ThemeName, ThemeColors> = {
  light: {
    canvas: '#F8F9FB',
    surface: '#FFFFFF',
    surface2: '#F2F3F6',
    line: '#E2E4E8',
    lineStrong: '#C9CCD3',
    ink: '#1E1E24',
    muted: '#6B6B75',
    faint: '#9A9AA3',
    brand: '#FF6B35',
    brandFill: '#CC4A14',
    brandFillPressed: '#B83F12',
    brandText: '#C2410C',
    brandSoft: '#FFF1EB',
    onBrand: '#FFFFFF',
    success: '#047857',
    successSoft: '#ECFDF5',
    warning: '#B45309',
    warningSoft: '#FFFBEB',
    danger: '#BE123C',
    dangerFill: '#E11D48',
    dangerSoft: '#FFF1F2',
    info: '#4338CA',
    infoSoft: '#EEF2FF',
    overlay: 'rgba(18, 18, 22, 0.48)',
  },
  dark: {
    canvas: '#121216',
    surface: '#1E1E24',
    surface2: '#26262E',
    line: '#2E2E37',
    lineStrong: '#41414C',
    ink: '#F4F4F6',
    muted: '#A1A1AA',
    faint: '#71717A',
    brand: '#FF6B35',
    brandFill: '#CC4A14',
    brandFillPressed: '#B83F12',
    brandText: '#FF8A5C',
    brandSoft: '#3A2219',
    onBrand: '#FFFFFF',
    success: '#34D399',
    successSoft: '#123227',
    warning: '#FBBF24',
    warningSoft: '#33290F',
    danger: '#FB7185',
    dangerFill: '#E11D48',
    dangerSoft: '#3A1820',
    info: '#A5B4FC',
    infoSoft: '#22244A',
    overlay: 'rgba(0, 0, 0, 0.6)',
  },
};

/** camelCase token name -> CSS variable name, e.g. brandFill -> --mz-brand-fill. */
export function cssVarName(token: keyof ThemeColors): string {
  return '--mz-' + token.replace(/([a-z])([A-Z0-9])/g, '$1-$2').toLowerCase();
}

/** Smallest touch target, in CSS px (Android and Apple guidance: 44-48). */
export const TOUCH_MIN_PX = 44;

/** Corner radius scale, in px. Cards 16, controls 12, pills fully round. */
export const RADIUS = { control: 12, card: 16 } as const;
