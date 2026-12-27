import { Prisma } from '@prisma/client';
import { campaignStatus } from '../app-content/content.service';
import { segmentOf } from '../customers/customers.service';
import { computeTotals, couponDiscount } from './order-pricing';
import { ORDER_TRANSITIONS } from './order-selects';
import { paymentStatusOf } from './orders.service';

const D = (v: string | number) => new Prisma.Decimal(v);
const store = { defaultShippingFee: '25.00', freeShippingThreshold: '200.00', taxRatePercent: 15 };

describe('order pricing', () => {
  it('applies a percentage coupon capped by maxDiscount', () => {
    expect(couponDiscount(D(1000), { discountType: 'PERCENTAGE', discountValue: '10', maxDiscount: '50' }).toFixed(2)).toBe('50.00');
    expect(couponDiscount(D(240), { discountType: 'PERCENTAGE', discountValue: '10', maxDiscount: '50' }).toFixed(2)).toBe('24.00');
  });

  it('never discounts more than the subtotal', () => {
    expect(couponDiscount(D(30), { discountType: 'FIXED', discountValue: '50', maxDiscount: null }).toFixed(2)).toBe('30.00');
  });

  it('gives free shipping at the threshold (after discount) and charges VAT on goods + shipping', () => {
    const t = computeTotals([{ unitPrice: D(120), quantity: 2 }], store, { discountType: 'PERCENTAGE', discountValue: '10', maxDiscount: '50' });
    expect([t.subtotal, t.discountAmount, t.shippingFee, t.taxAmount, t.totalAmount].map((x) => x.toFixed(2))).toEqual([
      '240.00', '24.00', '0.00', '32.40', '248.40',
    ]);
  });

  it('charges shipping below the threshold', () => {
    const t = computeTotals([{ unitPrice: D(120), quantity: 1 }], store);
    expect([t.shippingFee, t.taxAmount, t.totalAmount].map((x) => x.toFixed(2))).toEqual(['25.00', '21.75', '166.75']);
  });

  it('rounds half-up to 2 decimals', () => {
    const t = computeTotals([{ unitPrice: D('33.33'), quantity: 3 }], { ...store, freeShippingThreshold: null, defaultShippingFee: '0' });
    expect(t.subtotal.toFixed(2)).toBe('99.99');
    expect(t.taxAmount.toFixed(2)).toBe('15.00'); // 14.9985 → 15.00
  });

  it('uses explicit delivery fee independently of freeShippingThreshold when provided', () => {
    const t = computeTotals(
      [{ unitPrice: D(5000), quantity: 2 }],
      { defaultShippingFee: '25.00', freeShippingThreshold: '200.00', taxRatePercent: 0 },
      { discountType: 'FIXED', discountValue: '1000', maxDiscount: null },
      D('1500'),
    );
    expect([t.subtotal, t.discountAmount, t.shippingFee, t.taxAmount, t.totalAmount].map((x) => x.toFixed(2))).toEqual([
      '10000.00', '1000.00', '1500.00', '0.00', '10500.00',
    ]);
  });

  it('supports zero explicit delivery fee and applies VAT on discounted goods + delivery fee', () => {
    const t = computeTotals(
      [{ unitPrice: D(5000), quantity: 1 }],
      { defaultShippingFee: '1500.00', freeShippingThreshold: null, taxRatePercent: 5 },
      { discountType: 'PERCENTAGE', discountValue: '10', maxDiscount: null },
      D('0'),
    );
    expect([t.subtotal, t.discountAmount, t.shippingFee, t.taxAmount, t.totalAmount].map((x) => x.toFixed(2))).toEqual([
      '5000.00', '500.00', '0.00', '225.00', '4725.00',
    ]);
  });
});

describe('order lifecycle rules', () => {
  it('only allows documented transitions', () => {
    expect(ORDER_TRANSITIONS.PENDING).toEqual(['CONFIRMED', 'CANCELLED']);
    expect(ORDER_TRANSITIONS.SHIPPED).toEqual(['DELIVERED', 'RETURNED']);
    expect(ORDER_TRANSITIONS.PENDING).not.toContain('DELIVERED');
    expect(ORDER_TRANSITIONS.CANCELLED).toEqual([]);
    expect(ORDER_TRANSITIONS.RETURNED).toEqual([]);
  });

  it('every non-final state can reach a final state', () => {
    for (const [from, next] of Object.entries(ORDER_TRANSITIONS)) {
      if (from === 'CANCELLED' || from === 'RETURNED') continue;
      expect(next.length).toBeGreaterThan(0);
    }
  });
});

describe('payment status', () => {
  it.each([
    ['100', '0', '0', 'UNPAID'],
    ['100', '40', '0', 'PENDING'],
    ['100', '100', '0', 'PAID'],
    ['100', '100', '30', 'PARTIALLY_REFUNDED'],
    ['100', '100', '100', 'REFUNDED'],
  ])('total %s, paid %s, refunded %s → %s', (total, paid, refunded, expected) => {
    expect(paymentStatusOf(D(total), D(paid), D(refunded))).toBe(expected);
  });
});

describe('customer segments', () => {
  const now = new Date('2026-06-01T00:00:00Z').getTime();
  const daysAgo = (n: number) => new Date(now - n * 86_400_000);
  const base = { createdAt: daysAgo(200), totalSpend: D(0), orderCount: 0, lastOrderAt: null as Date | null };

  it('VIP by spend or order count', () => {
    expect(segmentOf({ ...base, totalSpend: D(2500), orderCount: 3, lastOrderAt: daysAgo(10) }, now)).toBe('VIP');
    expect(segmentOf({ ...base, totalSpend: D(100), orderCount: 12, lastOrderAt: daysAgo(10) }, now)).toBe('VIP');
  });
  it('NEW within 30 days, INACTIVE when older without orders', () => {
    expect(segmentOf({ ...base, createdAt: daysAgo(5) }, now)).toBe('NEW');
    expect(segmentOf(base, now)).toBe('INACTIVE');
  });
  it('AT_RISK after 90 days without ordering, otherwise REGULAR', () => {
    expect(segmentOf({ ...base, orderCount: 2, totalSpend: D(300), lastOrderAt: daysAgo(120) }, now)).toBe('AT_RISK');
    expect(segmentOf({ ...base, orderCount: 2, totalSpend: D(300), lastOrderAt: daysAgo(20) }, now)).toBe('REGULAR');
  });
});

describe('campaign status', () => {
  const now = new Date('2026-06-01T12:00:00Z');
  const c = (isActive: boolean, start: string, end: string) => ({ isActive, startsAt: new Date(start), endsAt: new Date(end) });
  it('derives DRAFT / SCHEDULED / ACTIVE / ENDED', () => {
    expect(campaignStatus(c(false, '2026-05-01', '2026-07-01'), now)).toBe('DRAFT');
    expect(campaignStatus(c(true, '2026-06-10', '2026-07-01'), now)).toBe('SCHEDULED');
    expect(campaignStatus(c(true, '2026-05-01', '2026-07-01'), now)).toBe('ACTIVE');
    expect(campaignStatus(c(true, '2026-04-01', '2026-05-01'), now)).toBe('ENDED');
  });
});
