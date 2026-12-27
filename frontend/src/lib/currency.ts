/**
 * Dual currency for the dashboard. Mirrors backend/src/modules/currency/currency.ts:
 *   * YER is the fixed base currency: orders, payments, coupons, shipping, purchases and reports are YER.
 *   * Product prices are entered in YER or SAR; SAR amounts are converted with the current SAR→YER rate.
 *   * YER value = round_half_up(amount × rate, 2 dp).
 *
 * The preview is computed here with exact integer (BigInt) arithmetic so it always equals what the API
 * stores; the server still does the real conversion — the dashboard never sends converted prices.
 */
export const BASE_CURRENCY = "YER";
export const PRODUCT_CURRENCIES = ["YER", "SAR"] as const;
export type ProductCurrency = (typeof PRODUCT_CURRENCIES)[number];

export const AMOUNT_PATTERN = /^\d{1,10}(\.\d{1,2})?$/;
/** YER per 1 SAR: positive, at most 4 decimals (same rule as the API). */
export const RATE_PATTERN = /^\d{1,7}(\.\d{1,4})?$/;
export const MAX_RATE = "1000000";

/** "12.3" with dp=2 → 1230n. null when the text is not a plain non-negative decimal with ≤ dp decimals. */
function scaled(value: string | null | undefined, dp: number): bigint | null {
  const s = (value ?? "").trim();
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m || (m[2]?.length ?? 0) > dp) return null;
  return BigInt(m[1] + (m[2] ?? "").padEnd(dp, "0"));
}

function unscale(n: bigint, dp: number): string {
  const neg = n < 0n;
  const abs = (neg ? -n : n).toString().padStart(dp + 1, "0");
  const out = dp ? `${abs.slice(0, -dp)}.${abs.slice(-dp)}` : abs;
  return neg ? `-${out}` : out;
}

/** Valid exchange rate: matches RATE_PATTERN, > 0 and ≤ MAX_RATE. */
export function isValidRate(rate: string | null | undefined): boolean {
  const s = (rate ?? "").trim();
  if (!RATE_PATTERN.test(s)) return false;
  const n = scaled(s, 4)!;
  return n > 0n && n <= scaled(MAX_RATE, 4)!;
}

export function isAmount(value: string | null | undefined): boolean {
  return AMOUNT_PATTERN.test((value ?? "").trim());
}

/** > 0 (amount strings). */
export function isPositiveAmount(value: string | null | undefined): boolean {
  const n = scaled(value, 2);
  return n !== null && n > 0n;
}

/** a < b for amount strings (false when either is invalid). */
export function amountLessThan(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = scaled(a, 2);
  const y = scaled(b, 2);
  return x !== null && y !== null && x < y;
}

/**
 * YER value of an amount entered in `currency`, as a 2-dp string; null when the amount is not valid
 * or (for SAR) no valid rate is known. A YER amount is returned unchanged — never converted twice.
 */
export function toYer(amount: string | null | undefined, currency: ProductCurrency, rate: string | null | undefined): string | null {
  const a = scaled(amount, 2);
  if (a === null) return null;
  if (currency === BASE_CURRENCY) return unscale(a, 2);
  if (!isValidRate(rate)) return null;
  const product = a * scaled(rate, 4)!; // 6 dp
  return unscale((product + 5_000n) / 10_000n, 2); // half-up to 2 dp (non-negative)
}

/** a + b (2-dp amount strings; invalid → null). */
export function addAmounts(a: string | null | undefined, b: string | null | undefined): string | null {
  const x = scaled(a, 2);
  const y = scaled(b, 2);
  return x === null || y === null ? null : unscale(x + y, 2);
}

/** a − b (may be negative). */
export function subtractAmounts(a: string | null | undefined, b: string | null | undefined): string | null {
  const x = scaled(a, 2);
  const y = scaled(b, 2);
  return x === null || y === null ? null : unscale(x - y, 2);
}

/** (price − cost) ÷ price × 100, 1 dp, as a string ("0.0" for a zero price). Currency-independent. */
export function marginPercent(price: string | null | undefined, cost: string | null | undefined): string | null {
  const p = scaled(price, 2);
  const c = scaled(cost, 2);
  if (p === null || c === null) return null;
  if (p === 0n) return "0.0";
  const tenths = ((p - c) * 2000n) / p; // 2 × tenths of a percent
  const rounded = tenths >= 0n ? (tenths + 1n) / 2n : (tenths - 1n) / 2n;
  return unscale(rounded, 1);
}

/** "140.0000" / "140" → "140"; "140.2500" → "140.25". */
export function formatRate(rate: string | null | undefined): string {
  const s = (rate ?? "").trim();
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}
