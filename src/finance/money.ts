// Money helpers. All sums are done in integer paise so repeated additions
// never drift; values are converted back to rupees (2 decimals) at the end.

/** Converts a rupee amount (number or numeric string) to integer paise. Invalid → 0. */
export function toPaise(rupees: unknown): number {
  const n = typeof rupees === 'string' ? parseFloat(rupees) : Number(rupees);
  if (!isFinite(n)) return 0;
  // toFixed(6) removes binary noise such as 1.005 * 100 = 100.49999999999999.
  return Math.round(Number((n * 100).toFixed(6)));
}

export function fromPaise(paise: number): number {
  return paise / 100;
}

/** Rounds a rupee amount to the nearest paisa (half away from zero). */
export function roundRupees(rupees: unknown): number {
  return fromPaise(toPaise(rupees));
}

/** Sums rupee amounts exactly (via paise). */
export function sumRupees(values: Iterable<unknown>): number {
  let total = 0;
  for (const v of values) total += toPaise(v);
  return fromPaise(total);
}

/** `pct` percent of a rupee amount, rounded to the paisa. */
export function percentOf(rupees: unknown, pct: number): number {
  const p = toPaise(rupees);
  if (!isFinite(pct)) return 0;
  return fromPaise(Math.round(Number(((p * pct) / 100).toFixed(6))));
}
