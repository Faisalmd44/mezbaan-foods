// Phase 6a design system checks: tokens stay in sync with the CSS, text stays
// readable in both themes, touch targets stay at least 44px, fonts work
// offline, and kit code uses tokens instead of raw colours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { THEMES, TOUCH_MIN_PX, cssVarName, type ThemeColors, type ThemeName } from '../src/ui/tokens';
import { BUTTON_SIZES, BADGE_TONES, buttonClass, badgeClass, inputClass, cardClass, modalPanelClass, chipClass, SWITCH_HIT, MODAL_LAYER } from '../src/ui/styles';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const css = read('src/index.css');
const html = read('index.html');

/** Variables declared directly inside the first `selector { ... }` block. */
function cssBlockVars(selector: string): Map<string, string> {
  const start = css.indexOf(`\n${selector} {`);
  assert.ok(start >= 0, `missing ${selector} block in index.css`);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
  const vars = new Map<string, string>();
  for (const m of body.matchAll(/(--mz-[a-z0-9-]+)\s*:\s*([^;]+);/g)) vars.set(m[1], m[2].trim());
  return vars;
}

const blocks: Record<ThemeName, Map<string, string>> = { light: cssBlockVars(':root'), dark: cssBlockVars('html.dark') };

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('every token in tokens.ts has the same value in index.css, for light and dark', () => {
  for (const theme of ['light', 'dark'] as const) {
    for (const [token, value] of Object.entries(THEMES[theme])) {
      const name = cssVarName(token as keyof ThemeColors);
      assert.equal(blocks[theme].get(name)?.toLowerCase(), value.toLowerCase(), `${theme} ${name}`);
    }
  }
});

test('index.css declares no --mz colour that tokens.ts does not know (except the legacy dark fill)', () => {
  const known = new Set(Object.keys(THEMES.light).map((t) => cssVarName(t as keyof ThemeColors)));
  for (const theme of ['light', 'dark'] as const) {
    for (const name of blocks[theme].keys()) {
      if (name === '--mz-legacy-dark-fill') continue;
      assert.ok(known.has(name), `${theme}: ${name} is not in src/ui/tokens.ts`);
    }
  }
});

test('every token is exposed as a Tailwind colour (bg-*, text-*, border-*)', () => {
  for (const token of Object.keys(THEMES.light)) {
    const v = cssVarName(token as keyof ThemeColors);
    const utility = v.replace('--mz-', '--color-');
    assert.ok(css.includes(`${utility}: var(${v});`), `missing ${utility} in @theme`);
  }
});

test('text and background pairs meet WCAG AA (4.5:1) in both themes', () => {
  const pairs: Array<[keyof ThemeColors, keyof ThemeColors]> = [
    ['ink', 'canvas'], ['ink', 'surface'], ['ink', 'surface2'],
    ['muted', 'canvas'], ['muted', 'surface'], ['muted', 'surface2'],
    ['onBrand', 'brandFill'], ['onBrand', 'brandFillPressed'],
    ['brandText', 'surface'], ['brandText', 'brandSoft'],
    ['success', 'successSoft'], ['success', 'surface'],
    ['warning', 'warningSoft'], ['warning', 'surface'],
    ['danger', 'dangerSoft'], ['danger', 'surface'],
    ['info', 'infoSoft'], ['info', 'surface'],
    ['surface', 'ink'], // inverse button
  ];
  for (const theme of ['light', 'dark'] as const) {
    const t = THEMES[theme];
    for (const [fg, bg] of pairs) {
      const ratio = contrast(t[fg], t[bg]);
      assert.ok(ratio >= 4.5, `${theme}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
    }
    // Danger button labels are white on dangerFill.
    assert.ok(contrast('#FFFFFF', t.dangerFill) >= 4.5, `${theme}: white on dangerFill`);
  }
});

test('the signature accent is still #FF6B35 in both themes', () => {
  assert.equal(THEMES.light.brand, '#FF6B35');
  assert.equal(THEMES.dark.brand, '#FF6B35');
  assert.equal(THEMES.light.ink, '#1E1E24');
  assert.equal(THEMES.dark.surface, '#1E1E24');
  assert.equal(THEMES.dark.canvas, '#121216');
});

test('every button size and the text field are at least 44px tall', () => {
  const px = (cls: string, prop: string) => Number(new RegExp(`${prop}-\\[(\\d+)px\\]`).exec(cls)?.[1] ?? NaN);
  for (const [size, cls] of Object.entries(BUTTON_SIZES)) {
    assert.ok(px(cls, 'min-h') >= TOUCH_MIN_PX, `button ${size}: ${cls}`);
    assert.ok(buttonClass({ size: size as keyof typeof BUTTON_SIZES }).includes(cls));
  }
  assert.ok(px(BUTTON_SIZES.icon, 'min-w') >= TOUCH_MIN_PX, 'icon button width');
  assert.ok(px(inputClass(), 'min-h') >= TOUCH_MIN_PX, 'input height');
  assert.ok(px(chipClass(), 'min-h') >= TOUCH_MIN_PX, 'chip height');
  assert.ok(px(SWITCH_HIT, 'min-h') >= TOUCH_MIN_PX && px(SWITCH_HIT, 'min-w') >= TOUCH_MIN_PX, 'switch tap area');
  assert.equal(TOUCH_MIN_PX, 44);
  assert.ok(buttonClass().includes('[&>svg]:shrink-0'), 'button icons never get squeezed in narrow buttons');
});

test('amounts line up: numeric fields and badges use tabular figures', () => {
  assert.ok(inputClass({ numeric: true }).split(' ').includes('tabular-nums'));
  assert.ok(!inputClass().split(' ').includes('tabular-nums'));
  assert.ok(badgeClass().split(' ').includes('tabular-nums'));
});

test('cards use a 1px border and no drop shadow; only sheets use the pop shadow', () => {
  const card = cardClass().split(' ');
  assert.ok(card.includes('border') && card.includes('border-line') && card.includes('rounded-card'));
  assert.ok(!card.some((c) => c.startsWith('shadow')), card.join(' '));
  assert.ok(modalPanelClass().split(' ').includes('shadow-pop'));
  assert.match(css, /--radius-card: 16px;/);
  assert.match(css, /--radius-control: 12px;/);
});

test('fonts are bundled: no internet font links, and every @font-face file exists as a TrueType font', () => {
  assert.doesNotMatch(html, /fonts\.googleapis|fonts\.gstatic/);
  assert.doesNotMatch(css, /@import\s+url\(\s*['"]?https?:/);
  const urls = [...css.matchAll(/@font-face\s*{[^}]*url\('([^']+)'\)/g)].map((m) => m[1]);
  assert.equal(urls.length, 2, 'Plus Jakarta Sans and JetBrains Mono');
  for (const url of urls) {
    assert.ok(url.startsWith('/fonts/'), url);
    const file = join(root, 'public', url);
    assert.ok(existsSync(file), `missing ${file}`);
    const head = readFileSync(file).subarray(0, 4);
    assert.deepEqual([...head], [0, 1, 0, 0], `${url} is not a TrueType font`);
  }
  for (const lic of ['OFL-PlusJakartaSans.txt', 'OFL-JetBrainsMono.txt']) {
    assert.match(readFileSync(join(root, 'public/fonts', lic), 'utf8'), /SIL Open Font License/);
  }
  const preload = /<link rel="preload" href="([^"]+)" as="font"/.exec(html)?.[1];
  assert.ok(preload && urls.includes(preload), 'index.html preloads the main font');
});

// Colour utilities used by the kit must be real tokens (a typo such as
// `bg-surfce` would silently render with no colour).
const KIT_FILES = [
  ...readdirSync(join(root, 'src/ui')).filter((f) => /\.tsx?$/.test(f) && f !== 'tokens.ts').map((f) => `src/ui/${f}`),
  // Phase 6 redesigned screens follow the same rules.
  'src/components/Navigation.tsx',
  'src/components/HomeScreen.tsx',
  'src/components/PosScreen.tsx',
  'src/components/SalesOverview.tsx',
  'src/components/CloseDayCard.tsx',
  'src/components/ExpensesPanel.tsx',
  'src/components/RefundModal.tsx',
  'src/components/KhataPanel.tsx',
  'src/components/PurchasePanel.tsx',
  'src/components/StockPanel.tsx',
  'src/components/SuppliersPanel.tsx',
  'src/components/StaffScreen.tsx',
  'src/components/SettingsScreen.tsx',
  'src/components/KhataConversionCard.tsx',
  'src/components/AuditLogSheet.tsx',
  // Phase 6h polish
  'src/components/auth/AuthRoot.tsx',
  'src/components/ReceiptModal.tsx',
  'src/components/BluetoothPrinterModal.tsx',
  'src/components/MenuManageScreen.tsx',
  'src/components/AiAssistantModal.tsx',
  'src/components/BillDraftCard.tsx',
  // Phase 7b
  'src/components/VoiceListenPanel.tsx',
];

test('kit code uses tokens, not raw hex colours', () => {
  for (const rel of KIT_FILES) {
    const hits = read(rel).match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    assert.deepEqual(hits, [], `${rel} has raw colours`);
  }
});

test('every colour utility in the kit refers to a defined token', () => {
  const tokenNames = new Set(Object.keys(THEMES.light).map((t) => cssVarName(t as keyof ThemeColors).replace('--mz-', '')));
  const builtIn = new Set(['white', 'black', 'transparent', 'current', 'inherit']);
  const notColour = /^(xs|sm|base|lg|xl|\d?xl|left|right|center|justify|none|\d+|[rltbxy]|[rltbxy]-.*|\[.*\]|offset-2|ellipsis|wrap|nowrap|clip|dashed|dotted|solid|double)$/;
  const bad: string[] = [];
  for (const rel of KIT_FILES) {
    const src = read(rel);
    for (const m of src.matchAll(/(?<![\w\-,[])(?:[a-z-]+:)*(bg|text|border|ring-offset|ring)-([a-z0-9-]+(?:\/\d+)?)(?![\w-])/g)) {
      const name = m[2].replace(/\/\d+$/, '');
      if (notColour.test(name) || builtIn.has(name)) continue;
      if (!tokenNames.has(name)) bad.push(`${rel}: ${m[0]}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('badge tones cover the semantic set', () => {
  assert.deepEqual(Object.keys(BADGE_TONES).sort(), ['brand', 'danger', 'info', 'neutral', 'success', 'warning']);
});

test('the Phase 0-5 UI lock is lifted in AGENTS.md and the design rules are written down', () => {
  const agents = read('AGENTS.md');
  assert.doesNotMatch(agents, /DO NOT\*\* redesign/);
  assert.match(agents, /tabular-nums/);
  assert.match(agents, /44px/);
  assert.match(agents, /No new npm dependencies/);
});

test('kit sheets sit above old popups (receipt) but below the PIN screens, so a PIN request is never hidden', () => {
  const z = (cls: string) => Number(/z-\[(\d+)\]/.exec(cls)?.[1] ?? /z-(\d+)/.exec(cls)?.[1] ?? NaN);
  const modal = z(MODAL_LAYER);
  const auth = read('src/components/auth/AuthRoot.tsx');
  const authLayers = [...auth.matchAll(/fixed inset-0 z-\[(\d+)\]/g)].map((m) => Number(m[1]));
  assert.ok(authLayers.length >= 2, 'lock screen and PIN dialog found');
  for (const layer of authLayers) assert.ok(modal < layer, `modal z ${modal} must be below auth z ${layer}`);
  // Every older full-screen popup left in the app must sit below kit sheets
  // (the refund sheet opens from the receipt, PIN prompts open from anywhere).
  for (const rel of readdirSync(join(root, 'src/components')).filter((f) => f.endsWith('.tsx')).map((f) => `src/components/${f}`)) {
    for (const m of read(rel).matchAll(/fixed inset-0 (z-\S+)/g)) assert.ok(modal > z(m[1]), `${rel}: ${m[1]} must be below the kit sheet layer`);
  }
  assert.match(read('src/ui/Modal.tsx'), /MODAL_LAYER/);
});

test('phone fixes: the header name never shows half-cut, and the big Khata / Staff button pairs stack on narrow phones', () => {
  const nav = read('src/components/Navigation.tsx');
  const h1 = /<h1 className="([^"]+)">MEZBAAN<\/h1>/.exec(nav)?.[1] ?? '';
  assert.ok(h1 && !h1.includes('truncate'), 'MEZBAAN is shown whole or not at all');
  assert.match(nav, /hidden shrink-0 leading-tight min-\[480px\]:block/);
  for (const rel of ['src/components/KhataPanel.tsx', 'src/components/StaffScreen.tsx']) {
    assert.match(read(rel), /grid grid-cols-1 gap-2 min-\[400px\]:grid-cols-2/, rel);
  }
  assert.match(read('src/ui/Button.tsx'), /min-w-0 truncate/, 'button text shrinks with … instead of spilling out');
});
