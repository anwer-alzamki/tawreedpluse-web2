import { Prisma } from '@prisma/client';
import { D, round2 } from '../../common/utils/money';

/**
 * Customer prices are always YER and are read ONLY from the `…YER` columns, which already hold the
 * converted value (see modules/currency/currency.ts). Nothing here applies an exchange rate, so a
 * price can never be converted twice. Original (as-entered) prices are only for admin/audit use.
 */
interface YerPriceSource {
  sellingPriceYER: Prisma.Decimal | null;
  discountPriceYER: Prisma.Decimal | null;
}

interface YerVariantPrice {
  additionalPriceYER: Prisma.Decimal | null;
}

/** A SAR product saved before any exchange rate existed has no YER price and must not be sold. */
export class UnpricedProductError extends Error {
  constructor() {
    super('Product has no YER price (no SAR exchange rate set yet)');
  }
}

/** Visibility filter: only products with a YER price can be shown or sold to customers. */
export const PRICED: Prisma.ProductWhereInput = { sellingPriceYER: { not: null } };

export function isPriced(product: { sellingPriceYER: Prisma.Decimal | null }): boolean {
  return product.sellingPriceYER !== null;
}

function yer(value: Prisma.Decimal | null): Prisma.Decimal {
  if (value === null) throw new UnpricedProductError();
  return value;
}

function surcharge(variant?: YerVariantPrice | null): Prisma.Decimal {
  return variant ? yer(variant.additionalPriceYER) : D(0);
}

/** Customer-facing YER unit price: (discountPriceYER ?? sellingPriceYER) + variant.additionalPriceYER. */
export function unitPrice(product: YerPriceSource, variant?: YerVariantPrice | null): Prisma.Decimal {
  const base = product.discountPriceYER ?? yer(product.sellingPriceYER);
  return round2(D(base).plus(surcharge(variant)));
}

/** YER list (non-discounted) price including variant surcharge. */
export function listPrice(product: YerPriceSource, variant?: YerVariantPrice | null): Prisma.Decimal {
  return round2(yer(product.sellingPriceYER).plus(surcharge(variant)));
}

export function discountPercent(product: YerPriceSource): number {
  const selling = product.sellingPriceYER;
  if (!product.discountPriceYER || !selling || D(selling).isZero()) return 0;
  return D(selling).minus(product.discountPriceYER).div(selling).times(100).toDecimalPlaces(0).toNumber();
}

/** Unit price in the product's own currency, as entered (admin views and order audit snapshot). */
export function originalUnitPrice(
  product: { sellingPrice: Prisma.Decimal; discountPrice: Prisma.Decimal | null },
  variant?: { additionalPrice: Prisma.Decimal } | null,
): Prisma.Decimal {
  return round2(D(product.discountPrice ?? product.sellingPrice).plus(D(variant?.additionalPrice ?? 0)));
}
