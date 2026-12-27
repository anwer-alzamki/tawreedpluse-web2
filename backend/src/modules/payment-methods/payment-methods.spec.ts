import { DeliveryMethod, PaymentFeeType, PaymentMethod, PaymentMethodType, Prisma, type PaymentMethodConfig } from '@prisma/client';
import { computeTotals } from '../orders/order-pricing';
import { mapTypeToLegacyMethod } from './payment-methods.constants';
import {
  buildPaymentMethodSnapshot,
  checkMethodAvailability,
  computePaymentFee,
  primaryAccountIdentifier,
} from './payment-methods.service';

const D = (v: string | number) => new Prisma.Decimal(v);

function makeMethod(overrides: Partial<PaymentMethodConfig> = {}): PaymentMethodConfig {
  return {
    id: 'pm-1',
    code: 'kuraimi-bank',
    type: PaymentMethodType.BANK_TRANSFER,
    legacyMethod: null,
    nameEn: 'Kuraimi Bank Transfer',
    nameAr: 'التحويل عبر بنك الكريمي',
    providerNameEn: 'Al-Kuraimi Islamic Bank',
    providerNameAr: 'بنك الكريمي الإسلامي',
    descriptionEn: 'Fast bank transfer',
    descriptionAr: 'تحويل بنكي سريع',
    instructionsEn: 'Transfer the total and share the transfer number.',
    instructionsAr: 'حوّل المبلغ وأرسل رقم الحوالة.',
    logoUrl: '/uploads/payment-methods/kuraimi.png',
    beneficiaryName: 'SHELY Beauty Trading',
    accountNumber: '3012456789',
    iban: 'YE01KRM00003012456789',
    walletNumber: null,
    phoneNumber: '+967770001111',
    transferDetailsEn: 'Main branch - Sanaa',
    transferDetailsAr: 'الفرع الرئيسي - صنعاء',
    feeType: PaymentFeeType.NONE,
    feeValue: D('0.00'),
    availableCities: [],
    allowedDeliveryMethods: [],
    minOrderAmount: null,
    maxOrderAmount: null,
    requiresTransferProof: true,
    autoMarkPaidOnDelivery: false,
    isActive: true,
    sortOrder: 0,
    deletedAt: null,
    createdAt: new Date('2026-11-20T10:00:00Z'),
    updatedAt: new Date('2026-11-20T10:00:00Z'),
    ...overrides,
  };
}

describe('Dynamic Payment Methods — Unit Logic', () => {
  describe('computePaymentFee', () => {
    it('returns 0 for NONE', () => {
      expect(computePaymentFee(PaymentFeeType.NONE, D('500'), D('10000')).toFixed(2)).toBe('0.00');
    });

    it('returns fixed YER fee regardless of order amount', () => {
      expect(computePaymentFee(PaymentFeeType.FIXED, D('350.5'), D('10000')).toFixed(2)).toBe('350.50');
    });

    it('computes percentage fee rounded half-up to 2 decimals', () => {
      expect(computePaymentFee(PaymentFeeType.PERCENTAGE, D('2.5'), D('10000')).toFixed(2)).toBe('250.00');
      expect(computePaymentFee(PaymentFeeType.PERCENTAGE, D('1.5'), D('333.33')).toFixed(2)).toBe('5.00');
    });
  });

  describe('checkMethodAvailability', () => {
    it('rejects disabled and archived methods', () => {
      expect(checkMethodAvailability(makeMethod({ isActive: false }))).toEqual({
        available: false,
        code: 'DISABLED',
        message: 'Selected payment method is currently disabled',
      });
      expect(checkMethodAvailability(makeMethod({ deletedAt: new Date() }))).toEqual({
        available: false,
        code: 'ARCHIVED',
        message: 'Selected payment method is no longer available',
      });
    });

    it('enforces case-insensitive city restrictions when configured', () => {
      const restricted = makeMethod({ availableCities: ['Sanaa', 'Aden'] });
      expect(checkMethodAvailability(restricted, { city: '  sanaa  ' }).available).toBe(true);
      expect(checkMethodAvailability(restricted, { city: 'Taiz' })).toMatchObject({
        available: false,
        code: 'CITY_NOT_SUPPORTED',
      });
    });

    it('enforces allowedDeliveryMethods and min/max order amount bounds', () => {
      const restricted = makeMethod({
        allowedDeliveryMethods: [DeliveryMethod.HOME_DELIVERY],
        minOrderAmount: D('2000'),
        maxOrderAmount: D('50000'),
      });
      expect(
        checkMethodAvailability(restricted, {
          deliveryMethod: DeliveryMethod.PICKUP_POINT,
          orderAmount: D('5000'),
        }),
      ).toMatchObject({ available: false, code: 'DELIVERY_METHOD_NOT_SUPPORTED' });

      expect(
        checkMethodAvailability(restricted, {
          deliveryMethod: DeliveryMethod.HOME_DELIVERY,
          orderAmount: D('1500'),
        }),
      ).toMatchObject({ available: false, code: 'BELOW_MIN_ORDER' });

      expect(
        checkMethodAvailability(restricted, {
          deliveryMethod: DeliveryMethod.HOME_DELIVERY,
          orderAmount: D('60000'),
        }),
      ).toMatchObject({ available: false, code: 'ABOVE_MAX_ORDER' });

      expect(
        checkMethodAvailability(restricted, {
          deliveryMethod: DeliveryMethod.HOME_DELIVERY,
          orderAmount: D('12000'),
        }).available,
      ).toBe(true);
    });
  });

  describe('buildPaymentMethodSnapshot & primaryAccountIdentifier', () => {
    it('prefers walletNumber over accountNumber, iban, and phoneNumber', () => {
      expect(primaryAccountIdentifier(makeMethod({ walletNumber: '777888999', accountNumber: '12345' }))).toBe('777888999');
      expect(primaryAccountIdentifier(makeMethod({ walletNumber: null, accountNumber: '3012456789' }))).toBe('3012456789');
      expect(primaryAccountIdentifier(makeMethod({ walletNumber: null, accountNumber: null, iban: 'YE01' }))).toBe('YE01');
      expect(primaryAccountIdentifier(makeMethod({ walletNumber: null, accountNumber: null, iban: null, phoneNumber: '+967770001111' }))).toBe('+967770001111');
    });

    it('captures all required immutable snapshot fields without sensitive internals', () => {
      const m = makeMethod({ feeType: PaymentFeeType.FIXED, feeValue: D('250') });
      const snap = buildPaymentMethodSnapshot(m, D('250'), 'YER', '2026-11-21T12:00:00.000Z');
      expect(snap).toEqual({
        paymentMethodId: 'pm-1',
        code: 'kuraimi-bank',
        type: PaymentMethodType.BANK_TRANSFER,
        nameEn: 'Kuraimi Bank Transfer',
        nameAr: 'التحويل عبر بنك الكريمي',
        providerNameEn: 'Al-Kuraimi Islamic Bank',
        providerNameAr: 'بنك الكريمي الإسلامي',
        beneficiaryName: 'SHELY Beauty Trading',
        accountIdentifier: '3012456789',
        accountNumber: '3012456789',
        iban: 'YE01KRM00003012456789',
        walletNumber: null,
        phoneNumber: '+967770001111',
        transferDetailsEn: 'Main branch - Sanaa',
        transferDetailsAr: 'الفرع الرئيسي - صنعاء',
        instructionsEn: 'Transfer the total and share the transfer number.',
        instructionsAr: 'حوّل المبلغ وأرسل رقم الحوالة.',
        logoUrl: '/uploads/payment-methods/kuraimi.png',
        feeType: PaymentFeeType.FIXED,
        feeValue: '250.00',
        feeAmount: '250.00',
        currency: 'YER',
        requiresTransferProof: true,
        autoMarkPaidOnDelivery: false,
        snapshotAt: '2026-11-21T12:00:00.000Z',
      });
    });

    it('maps dynamic method types to compatible legacy PaymentMethod enums', () => {
      expect(mapTypeToLegacyMethod(PaymentMethodType.CASH)).toBe(PaymentMethod.CASH_ON_DELIVERY);
      expect(mapTypeToLegacyMethod(PaymentMethodType.CARD)).toBe(PaymentMethod.CREDIT_CARD);
      expect(mapTypeToLegacyMethod(PaymentMethodType.ELECTRONIC_WALLET)).toBe(PaymentMethod.BANK_TRANSFER);
      expect(mapTypeToLegacyMethod(PaymentMethodType.MONEY_TRANSFER)).toBe(PaymentMethod.BANK_TRANSFER);
      expect(mapTypeToLegacyMethod(PaymentMethodType.CUSTOM, PaymentMethod.TABBY)).toBe(PaymentMethod.TABBY);
    });
  });

  describe('computeTotals with optional payment fee', () => {
    it('adds server-computed YER payment fee to totalAmount without changing subtotal/shipping/tax', () => {
      const t = computeTotals(
        [{ unitPrice: D('5000'), quantity: 2 }],
        { defaultShippingFee: '1500.00', freeShippingThreshold: null, taxRatePercent: 5 },
        null,
        D('1500'),
        D('300'),
      );
      expect(t.subtotal.toFixed(2)).toBe('10000.00');
      expect(t.shippingFee.toFixed(2)).toBe('1500.00');
      expect(t.taxAmount.toFixed(2)).toBe('575.00');
      expect(t.totalAmount.toFixed(2)).toBe('12375.00');
    });
  });
});
