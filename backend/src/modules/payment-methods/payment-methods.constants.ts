import { PaymentFeeType, PaymentMethod, PaymentMethodType } from '@prisma/client';

export const PAYMENT_PHONE_RULE = /^\+?[0-9 ()-]{7,20}$/;
export const PAYMENT_PHONE_MESSAGE = 'phoneNumber must be 7-20 valid phone characters';

export interface PaymentMethodSnapshot {
  paymentMethodId: string | null;
  code: string;
  type: PaymentMethodType;
  nameEn: string;
  nameAr: string;
  providerNameEn: string | null;
  providerNameAr: string | null;
  beneficiaryName: string | null;
  accountIdentifier: string | null;
  accountNumber: string | null;
  iban: string | null;
  walletNumber: string | null;
  phoneNumber: string | null;
  transferDetailsEn: string | null;
  transferDetailsAr: string | null;
  instructionsEn: string | null;
  instructionsAr: string | null;
  logoUrl: string | null;
  feeType: PaymentFeeType;
  feeValue: string;
  feeAmount: string;
  currency: string;
  requiresTransferProof: boolean;
  autoMarkPaidOnDelivery: boolean;
  snapshotAt: string;
}

export interface StarterPaymentMethodSeed {
  code: string;
  type: PaymentMethodType;
  legacyMethod: PaymentMethod;
  nameEn: string;
  nameAr: string;
  descriptionEn: string;
  descriptionAr: string;
  instructionsEn: string;
  instructionsAr: string;
  feeType: PaymentFeeType;
  feeValue: string;
  requiresTransferProof: boolean;
  autoMarkPaidOnDelivery: boolean;
  isActive: boolean;
  sortOrder: number;
}

/**
 * Initial starter payment methods seeded only on fresh databases when codes do not exist.
 * Administrators can freely edit, disable, reorder, archive, or replace these at any time.
 */
export const STARTER_PAYMENT_METHODS: readonly StarterPaymentMethodSeed[] = [
  {
    code: 'cash-on-delivery',
    type: PaymentMethodType.CASH,
    legacyMethod: PaymentMethod.CASH_ON_DELIVERY,
    nameEn: 'Cash on Delivery',
    nameAr: 'الدفع عند الاستلام',
    descriptionEn: 'Pay in cash upon receiving your order',
    descriptionAr: 'ادفع نقداً عند استلام طلبك',
    instructionsEn: 'Please have the exact order total ready in YER upon delivery or pickup.',
    instructionsAr: 'يرجى تجهيز مبلغ الطلب بالريال اليمني عند التوصيل أو الاستلام.',
    feeType: PaymentFeeType.NONE,
    feeValue: '0.00',
    requiresTransferProof: false,
    autoMarkPaidOnDelivery: true,
    isActive: true,
    sortOrder: 0,
  },
  {
    code: 'bank-transfer',
    type: PaymentMethodType.BANK_TRANSFER,
    legacyMethod: PaymentMethod.BANK_TRANSFER,
    nameEn: 'Bank Transfer',
    nameAr: 'تحويل بنكي',
    descriptionEn: 'Transfer the order total to our store bank account',
    descriptionAr: 'قم بتحويل مبلغ الطلب إلى الحساب البنكي للمتجر',
    instructionsEn: 'Transfer the order total and keep the transfer reference ready for confirmation.',
    instructionsAr: 'قم بتحويل إجمالي الطلب واحتفظ برقم الحوالة أو الإيصال لتأكيد الطلب.',
    feeType: PaymentFeeType.NONE,
    feeValue: '0.00',
    requiresTransferProof: true,
    autoMarkPaidOnDelivery: false,
    isActive: true,
    sortOrder: 1,
  },
] as const;

export function mapTypeToLegacyMethod(type: PaymentMethodType, legacyMethod?: PaymentMethod | null): PaymentMethod {
  if (legacyMethod) return legacyMethod;
  switch (type) {
    case PaymentMethodType.CASH:
      return PaymentMethod.CASH_ON_DELIVERY;
    case PaymentMethodType.CARD:
      return PaymentMethod.CREDIT_CARD;
    case PaymentMethodType.BANK_TRANSFER:
    case PaymentMethodType.ELECTRONIC_WALLET:
    case PaymentMethodType.MONEY_TRANSFER:
    case PaymentMethodType.CUSTOM:
    default:
      return PaymentMethod.BANK_TRANSFER;
  }
}

export function legacyMethodFallbackMeta(method: PaymentMethod): {
  code: string;
  type: PaymentMethodType;
  nameEn: string;
  nameAr: string;
  autoMarkPaidOnDelivery: boolean;
} {
  switch (method) {
    case PaymentMethod.CASH_ON_DELIVERY:
      return {
        code: 'cash-on-delivery',
        type: PaymentMethodType.CASH,
        nameEn: 'Cash on Delivery',
        nameAr: 'الدفع عند الاستلام',
        autoMarkPaidOnDelivery: true,
      };
    case PaymentMethod.CREDIT_CARD:
      return {
        code: 'credit-card',
        type: PaymentMethodType.CARD,
        nameEn: 'Credit Card',
        nameAr: 'بطاقة ائتمانية',
        autoMarkPaidOnDelivery: false,
      };
    case PaymentMethod.APPLE_PAY:
      return {
        code: 'apple-pay',
        type: PaymentMethodType.CARD,
        nameEn: 'Apple Pay',
        nameAr: 'Apple Pay',
        autoMarkPaidOnDelivery: false,
      };
    case PaymentMethod.BANK_TRANSFER:
      return {
        code: 'bank-transfer',
        type: PaymentMethodType.BANK_TRANSFER,
        nameEn: 'Bank Transfer',
        nameAr: 'تحويل بنكي',
        autoMarkPaidOnDelivery: false,
      };
    case PaymentMethod.TABBY:
      return {
        code: 'tabby',
        type: PaymentMethodType.CUSTOM,
        nameEn: 'Tabby',
        nameAr: 'تابي',
        autoMarkPaidOnDelivery: false,
      };
    case PaymentMethod.TAMARA:
      return {
        code: 'tamara',
        type: PaymentMethodType.CUSTOM,
        nameEn: 'Tamara',
        nameAr: 'تمارا',
        autoMarkPaidOnDelivery: false,
      };
  }
}
