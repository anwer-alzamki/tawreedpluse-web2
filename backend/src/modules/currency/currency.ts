import { BadRequestException } from '@nestjs/common';
import { Currency, Prisma } from '@prisma/client';
import { D, round2, type DecimalInput } from '../../common/utils/money';

/**
 * Dual-currency rules (single source of truth):
 *   * YER is the base currency. Every customer price, cart, order, payment, coupon, shipping fee and
 *     report amount is YER.
 *   * A product's prices are entered in YER or SAR (`Product.currency`). The entered amounts are kept
 *     as-is; their YER value is stored in the matching `…YER` column and is the only value customer
 *     code reads. Conversion happens once, from the original amount — never from a YER value.
 *   * YER value = original                         (YER products)
 *               = round_half_up(original × rate, 2) (SAR products, rate = current SAR→YER rate)
 */
export const BASE_CURRENCY = Currency.YER;
export const FOREIGN_CURRENCIES: readonly Currency[] = [Currency.SAR];
export const SUPPORTED_CURRENCIES: readonly Currency[] = Object.values(Currency);

/** Exchange rate input: YER per 1 unit of foreign currency, > 0, at most 4 decimals. */
export const RATE_PATTERN = /^\d{1,7}(\.\d{1,4})?$/;
export const MAX_RATE = new Prisma.Decimal('1000000');

export class MissingExchangeRateError extends BadRequestException {
  constructor(currency: Currency = Currency.SAR) {
    super(`No ${currency}→${BASE_CURRENCY} exchange rate has been set. Set it in Settings → Currency before saving ${currency} prices.`);
  }
}

/** Parses and validates an exchange rate (positive, ≤ 4 decimals, below MAX_RATE). Throws 400 otherwise. */
export function parseRate(input: unknown): Prisma.Decimal {
  const s = typeof input === 'number' ? String(input) : typeof input === 'string' ? input.trim() : '';
  if (!RATE_PATTERN.test(s)) throw new BadRequestException('rate must be a positive number with at most 4 decimals');
  const rate = new Prisma.Decimal(s);
  if (rate.lessThanOrEqualTo(0)) throw new BadRequestException('rate must be greater than 0');
  if (rate.greaterThan(MAX_RATE)) throw new BadRequestException(`rate must not exceed ${MAX_RATE.toFixed()}`);
  return rate;
}

/**
 * Rates are serialised explicitly: the global Decimal JSON format is 2-dp money, which would
 * truncate a rate such as 140.1234. "140", "140.25", "140.1234".
 */
export function formatRate(rate: DecimalInput | null | undefined): string | null {
  if (rate === null || rate === undefined) return null;
  return D(rate).toDecimalPlaces(4).toFixed();
}

export function isForeign(currency: Currency): boolean {
  return currency !== BASE_CURRENCY;
}

/**
 * Converts an amount entered in `currency` to YER (half-up, 2 dp). A YER amount is returned as-is
 * (rounded only), so converting a YER value can never apply the rate a second time.
 */
export function toYer(amount: DecimalInput, currency: Currency, rate: Prisma.Decimal | null): Prisma.Decimal {
  if (!isForeign(currency)) return round2(amount);
  if (!rate) throw new MissingExchangeRateError(currency);
  return round2(D(amount).times(rate));
}

export function toYerOrNull(amount: DecimalInput | null | undefined, currency: Currency, rate: Prisma.Decimal | null): Prisma.Decimal | null {
  return amount === null || amount === undefined ? null : toYer(amount, currency, rate);
}

export interface OriginalProductPrices {
  purchasePrice: DecimalInput;
  sellingPrice: DecimalInput;
  discountPrice: DecimalInput | null;
}

/** YER columns for a product's entered prices. */
export function productYerPrices(p: OriginalProductPrices, currency: Currency, rate: Prisma.Decimal | null) {
  return {
    purchasePriceYER: toYer(p.purchasePrice, currency, rate),
    sellingPriceYER: toYer(p.sellingPrice, currency, rate),
    discountPriceYER: toYerOrNull(p.discountPrice, currency, rate),
  };
}

/** Key for the advisory lock that serialises rate changes against SAR price writes. */
export const EXCHANGE_RATE_LOCK_KEY = 0x5348_4c59; // "SHLY"

type TxClient = Prisma.TransactionClient;

/**
 * Recalculates the YER columns of every product priced in `currency` (and its variants) from the
 * original amounts. Set-based SQL inside the caller's transaction; Postgres ROUND(numeric, 2) rounds
 * half away from zero, which equals half-up for these non-negative amounts (same as `toYer`).
 * YER products are never touched. Returns the number of products updated.
 */
export async function recalculateForeignPrices(tx: TxClient, currency: Currency, rate: Prisma.Decimal): Promise<{ products: number; variants: number }> {
  if (!isForeign(currency)) throw new Error('Only foreign-currency prices are recalculated');
  const r = rate.toFixed();
  const products = await tx.$executeRaw`
    UPDATE "products"
       SET "purchasePriceYER" = ROUND("purchasePrice" * ${r}::numeric, 2),
           "sellingPriceYER"  = ROUND("sellingPrice" * ${r}::numeric, 2),
           "discountPriceYER" = CASE WHEN "discountPrice" IS NULL THEN NULL ELSE ROUND("discountPrice" * ${r}::numeric, 2) END
     WHERE "currency" = ${currency}::"Currency"`;
  const variants = await tx.$executeRaw`
    UPDATE "product_variants" v
       SET "additionalPriceYER" = ROUND(v."additionalPrice" * ${r}::numeric, 2)
      FROM "products" p
     WHERE p."id" = v."productId" AND p."currency" = ${currency}::"Currency"`;
  return { products, variants };
}
