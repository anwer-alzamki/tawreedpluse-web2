import { Prisma } from '@prisma/client';

export type Money = Prisma.Decimal;
export const Decimal = Prisma.Decimal;
export type DecimalInput = Prisma.Decimal | string | number;

/** Create a Decimal from any input (null/undefined → 0). */
export function D(value: DecimalInput | null | undefined): Prisma.Decimal {
  if (value === null || value === undefined || value === '') return new Prisma.Decimal(0);
  return new Prisma.Decimal(value);
}

/** Round half-up to 2 decimal places (currency precision). */
export function round2(value: DecimalInput): Prisma.Decimal {
  return D(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function sum(values: DecimalInput[]): Prisma.Decimal {
  return values.reduce<Prisma.Decimal>((acc, v) => acc.plus(D(v)), D(0));
}

export function min(a: DecimalInput, b: DecimalInput): Prisma.Decimal {
  return D(a).lessThan(D(b)) ? D(a) : D(b);
}

export function max(a: DecimalInput, b: DecimalInput): Prisma.Decimal {
  return D(a).greaterThan(D(b)) ? D(a) : D(b);
}

/** Money as fixed 2-dp string for API responses. */
export function money(value: DecimalInput | null | undefined): string {
  return round2(D(value)).toFixed(2);
}

/** Margin % = (price - cost) / price * 100, rounded to 2dp. Returns "0.00" for zero price. */
export function marginPercent(price: DecimalInput, cost: DecimalInput): string {
  const p = D(price);
  if (p.isZero()) return '0.00';
  return round2(p.minus(D(cost)).div(p).times(100)).toFixed(2);
}
