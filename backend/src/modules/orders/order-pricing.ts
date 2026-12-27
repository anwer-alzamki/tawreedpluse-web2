import { Prisma } from '@prisma/client';
import { D, round2, sum } from '../../common/utils/money';
import type { StoreSettings } from '../app-content/settings.service';

export interface CouponRule {
  discountType: 'PERCENTAGE' | 'FIXED';
  discountValue: Prisma.Decimal | string;
  maxDiscount: Prisma.Decimal | string | null;
}

export interface Totals {
  subtotal: Prisma.Decimal;
  discountAmount: Prisma.Decimal;
  shippingFee: Prisma.Decimal;
  taxAmount: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
}

/** Coupon discount on the merchandise subtotal (never exceeds it). */
export function couponDiscount(subtotal: Prisma.Decimal, coupon: CouponRule | null | undefined): Prisma.Decimal {
  if (!coupon) return D(0);
  let discount =
    coupon.discountType === 'PERCENTAGE' ? D(subtotal).times(coupon.discountValue).div(100) : D(coupon.discountValue);
  if (coupon.maxDiscount !== null && coupon.maxDiscount !== undefined && discount.greaterThan(coupon.maxDiscount)) {
    discount = D(coupon.maxDiscount);
  }
  if (discount.greaterThan(subtotal)) discount = D(subtotal);
  return round2(discount);
}

/**
 * Order totals (all half-up to 2 dp):
 *   shipping = explicitDeliveryFee when provided,
 *              else 0 when (subtotal − discount) ≥ freeShippingThreshold,
 *              else defaultShippingFee
 *   tax      = (subtotal − discount + shipping) × VAT%
 *   total    = subtotal − discount + shipping + tax + paymentFee
 */
export function computeTotals(
  lines: { unitPrice: Prisma.Decimal; quantity: number }[],
  store: Pick<StoreSettings, 'defaultShippingFee' | 'freeShippingThreshold' | 'taxRatePercent'>,
  coupon?: CouponRule | null,
  explicitDeliveryFee?: Prisma.Decimal | null,
  paymentFee?: Prisma.Decimal | null,
): Totals {
  const subtotal = round2(sum(lines.map((l) => D(l.unitPrice).times(l.quantity))));
  const discountAmount = couponDiscount(subtotal, coupon);
  const afterDiscount = subtotal.minus(discountAmount);
  let shippingFee: Prisma.Decimal;
  if (lines.length === 0) {
    shippingFee = D(0);
  } else if (explicitDeliveryFee !== undefined && explicitDeliveryFee !== null) {
    shippingFee = round2(explicitDeliveryFee);
  } else {
    const free = store.freeShippingThreshold !== null && afterDiscount.greaterThanOrEqualTo(D(store.freeShippingThreshold));
    shippingFee = free ? D(0) : round2(D(store.defaultShippingFee));
  }
  const resolvedPaymentFee = lines.length === 0 || !paymentFee ? D(0) : round2(paymentFee);
  const taxAmount = round2(afterDiscount.plus(shippingFee).times(store.taxRatePercent).div(100));
  const totalAmount = round2(afterDiscount.plus(shippingFee).plus(taxAmount).plus(resolvedPaymentFee));
  return { subtotal, discountAmount, shippingFee, taxAmount, totalAmount };
}
