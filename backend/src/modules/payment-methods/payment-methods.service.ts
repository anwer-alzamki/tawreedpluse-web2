import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  DeliveryMethod,
  PaymentFeeType,
  PaymentMethod,
  PaymentMethodConfig,
  PaymentMethodType,
  Prisma,
} from '@prisma/client';
import { CacheKeys } from '../../common/cache/cache-keys';
import { CacheService } from '../../common/cache/cache.service';
import { pick, type Lang } from '../../common/decorators';
import { D, money, round2 } from '../../common/utils/money';
import { orderByFrom, pageArgs, paginated } from '../../common/utils/pagination';
import { PrismaService } from '../../database/prisma.service';
import { BASE_CURRENCY } from '../currency/currency';
import {
  AdminPaymentMethodQueryDto,
  CreatePaymentMethodDto,
  PublicPaymentMethodQueryDto,
  ReorderPaymentMethodsDto,
  UpdatePaymentMethodDto,
  ValidatePaymentMethodDto,
} from './dto/payment-method.dto';
import {
  legacyMethodFallbackMeta,
  mapTypeToLegacyMethod,
  type PaymentMethodSnapshot,
} from './payment-methods.constants';

export type PaymentMethodDbClient = PrismaService | Prisma.TransactionClient;

export interface PaymentAvailabilityContext {
  city?: string | null;
  deliveryMethod?: DeliveryMethod | null;
  orderAmount?: Prisma.Decimal | string | null;
}

export interface CheckoutPaymentResolution {
  paymentMethodId: string | null;
  legacyMethod: PaymentMethod;
  paymentFee: Prisma.Decimal;
  snapshot: PaymentMethodSnapshot;
}

export interface ValidationFieldError {
  field: string;
  messages: string[];
}

function cleanStr(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

function slugifyCode(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56);
  return base || 'payment-method';
}

export function computePaymentFee(
  feeType: PaymentFeeType,
  feeValue: Prisma.Decimal | string | number,
  baseAmount?: Prisma.Decimal | string | number | null,
): Prisma.Decimal {
  if (feeType === PaymentFeeType.NONE) return D(0);
  const val = D(feeValue);
  if (val.lessThanOrEqualTo(0)) return D(0);
  if (feeType === PaymentFeeType.FIXED) return round2(val);
  // PERCENTAGE
  if (baseAmount === undefined || baseAmount === null) return D(0);
  const base = D(baseAmount);
  if (base.lessThanOrEqualTo(0)) return D(0);
  return round2(base.times(val).div(100));
}

export function primaryAccountIdentifier(
  row: Pick<PaymentMethodConfig, 'walletNumber' | 'accountNumber' | 'iban' | 'phoneNumber'>,
): string | null {
  return cleanStr(row.walletNumber) ?? cleanStr(row.accountNumber) ?? cleanStr(row.iban) ?? cleanStr(row.phoneNumber);
}

export function buildPaymentMethodSnapshot(
  row: PaymentMethodConfig,
  feeAmount: Prisma.Decimal,
  currency: string = BASE_CURRENCY,
  snapshotAt = new Date().toISOString(),
): PaymentMethodSnapshot {
  return {
    paymentMethodId: row.id,
    code: row.code,
    type: row.type,
    nameEn: row.nameEn,
    nameAr: row.nameAr,
    providerNameEn: row.providerNameEn ?? null,
    providerNameAr: row.providerNameAr ?? null,
    beneficiaryName: row.beneficiaryName ?? null,
    accountIdentifier: primaryAccountIdentifier(row),
    accountNumber: row.accountNumber ?? null,
    iban: row.iban ?? null,
    walletNumber: row.walletNumber ?? null,
    phoneNumber: row.phoneNumber ?? null,
    transferDetailsEn: row.transferDetailsEn ?? null,
    transferDetailsAr: row.transferDetailsAr ?? null,
    instructionsEn: row.instructionsEn ?? null,
    instructionsAr: row.instructionsAr ?? null,
    logoUrl: row.logoUrl ?? null,
    feeType: row.feeType,
    feeValue: money(row.feeValue),
    feeAmount: money(feeAmount),
    currency,
    requiresTransferProof: row.requiresTransferProof,
    autoMarkPaidOnDelivery: row.autoMarkPaidOnDelivery,
    snapshotAt,
  };
}

export function buildLegacyFallbackSnapshot(
  method: PaymentMethod,
  currency: string = BASE_CURRENCY,
  snapshotAt = new Date().toISOString(),
): PaymentMethodSnapshot {
  const meta = legacyMethodFallbackMeta(method);
  return {
    paymentMethodId: null,
    code: meta.code,
    type: meta.type,
    nameEn: meta.nameEn,
    nameAr: meta.nameAr,
    providerNameEn: null,
    providerNameAr: null,
    beneficiaryName: null,
    accountIdentifier: null,
    accountNumber: null,
    iban: null,
    walletNumber: null,
    phoneNumber: null,
    transferDetailsEn: null,
    transferDetailsAr: null,
    instructionsEn: null,
    instructionsAr: null,
    logoUrl: null,
    feeType: PaymentFeeType.NONE,
    feeValue: '0.00',
    feeAmount: '0.00',
    currency,
    requiresTransferProof: false,
    autoMarkPaidOnDelivery: meta.autoMarkPaidOnDelivery,
    snapshotAt,
  };
}

export function checkMethodAvailability(
  row: Pick<
    PaymentMethodConfig,
    'isActive' | 'deletedAt' | 'availableCities' | 'allowedDeliveryMethods' | 'minOrderAmount' | 'maxOrderAmount'
  >,
  ctx: PaymentAvailabilityContext = {},
): { available: true } | { available: false; code: string; message: string } {
  if (row.deletedAt !== null) {
    return { available: false, code: 'ARCHIVED', message: 'Selected payment method is no longer available' };
  }
  if (!row.isActive) {
    return { available: false, code: 'DISABLED', message: 'Selected payment method is currently disabled' };
  }
  if (ctx.city && row.availableCities.length > 0) {
    const normalizedCity = ctx.city.trim().toLowerCase();
    const supported = row.availableCities.some((c) => c.trim().toLowerCase() === normalizedCity);
    if (!supported) {
      return {
        available: false,
        code: 'CITY_NOT_SUPPORTED',
        message: 'Selected payment method is not available in the delivery city',
      };
    }
  }
  if (ctx.deliveryMethod && row.allowedDeliveryMethods.length > 0) {
    if (!row.allowedDeliveryMethods.includes(ctx.deliveryMethod)) {
      return {
        available: false,
        code: 'DELIVERY_METHOD_NOT_SUPPORTED',
        message: 'Selected payment method is not available for the chosen delivery method',
      };
    }
  }
  if (ctx.orderAmount !== undefined && ctx.orderAmount !== null) {
    const amt = D(ctx.orderAmount);
    if (row.minOrderAmount !== null && amt.lessThan(row.minOrderAmount)) {
      return {
        available: false,
        code: 'BELOW_MIN_ORDER',
        message: `Selected payment method requires a minimum order amount of ${money(row.minOrderAmount)} ${BASE_CURRENCY}`,
      };
    }
    if (row.maxOrderAmount !== null && amt.greaterThan(row.maxOrderAmount)) {
      return {
        available: false,
        code: 'ABOVE_MAX_ORDER',
        message: `Selected payment method is available up to ${money(row.maxOrderAmount)} ${BASE_CURRENCY}`,
      };
    }
  }
  return { available: true };
}

@Injectable()
export class PaymentMethodsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  private invalidateCache() {
    return this.cache.delByPrefix(CacheKeys.paymentMethods);
  }

  private validateFeeAndBounds(input: {
    feeType: PaymentFeeType;
    feeValue: Prisma.Decimal;
    minOrderAmount: Prisma.Decimal | null;
    maxOrderAmount: Prisma.Decimal | null;
  }) {
    const errors: ValidationFieldError[] = [];
    if (input.feeValue.lessThan(0)) {
      errors.push({ field: 'feeValue', messages: ['feeValue must be greater than or equal to 0'] });
    }
    if (input.feeType === PaymentFeeType.PERCENTAGE && input.feeValue.greaterThan(100)) {
      errors.push({ field: 'feeValue', messages: ['Percentage fee must be between 0 and 100'] });
    }
    if (input.minOrderAmount !== null && input.minOrderAmount.lessThan(0)) {
      errors.push({ field: 'minOrderAmount', messages: ['minOrderAmount must be non-negative'] });
    }
    if (input.maxOrderAmount !== null && input.maxOrderAmount.lessThan(0)) {
      errors.push({ field: 'maxOrderAmount', messages: ['maxOrderAmount must be non-negative'] });
    }
    if (
      input.minOrderAmount !== null &&
      input.maxOrderAmount !== null &&
      input.minOrderAmount.greaterThan(input.maxOrderAmount)
    ) {
      errors.push({
        field: 'maxOrderAmount',
        messages: ['maxOrderAmount must be greater than or equal to minOrderAmount'],
      });
    }
    if (errors.length) throw new BadRequestException({ message: 'Validation failed', errors });
  }

  private async resolveUniqueCode(requested: string | null | undefined, fallbackName: string, excludeId?: string): Promise<string> {
    if (requested) {
      const normalized = slugifyCode(requested);
      const conflict = await this.prisma.paymentMethodConfig.findFirst({
        where: { code: normalized, ...(excludeId ? { id: { not: excludeId } } : {}) },
        select: { id: true },
      });
      if (conflict) throw new ConflictException(`A payment method with code "${normalized}" already exists`);
      return normalized;
    }

    const base = slugifyCode(fallbackName);
    for (let i = 0; i < 20; i++) {
      const candidate = i === 0 ? base : `${base}-${i + 1}`;
      const conflict = await this.prisma.paymentMethodConfig.findFirst({
        where: { code: candidate, ...(excludeId ? { id: { not: excludeId } } : {}) },
        select: { id: true },
      });
      if (!conflict) return candidate;
    }
    return `${base}-${Date.now().toString(36)}`;
  }

  private toPublicMethod(row: PaymentMethodConfig, lang: Lang, orderAmount?: Prisma.Decimal | string | null) {
    const estimatedFee = computePaymentFee(row.feeType, row.feeValue, orderAmount);
    return {
      id: row.id,
      code: row.code,
      type: row.type,
      name: pick(lang, row.nameEn, row.nameAr),
      nameEn: row.nameEn,
      nameAr: row.nameAr,
      providerName: pick(lang, row.providerNameEn, row.providerNameAr),
      providerNameEn: row.providerNameEn,
      providerNameAr: row.providerNameAr,
      description: pick(lang, row.descriptionEn, row.descriptionAr),
      descriptionEn: row.descriptionEn,
      descriptionAr: row.descriptionAr,
      instructions: pick(lang, row.instructionsEn, row.instructionsAr),
      instructionsEn: row.instructionsEn,
      instructionsAr: row.instructionsAr,
      logoUrl: row.logoUrl,
      beneficiaryName: row.beneficiaryName,
      accountIdentifier: primaryAccountIdentifier(row),
      accountNumber: row.accountNumber,
      iban: row.iban,
      walletNumber: row.walletNumber,
      phoneNumber: row.phoneNumber,
      transferDetails: pick(lang, row.transferDetailsEn, row.transferDetailsAr),
      transferDetailsEn: row.transferDetailsEn,
      transferDetailsAr: row.transferDetailsAr,
      feeType: row.feeType,
      feeValue: money(row.feeValue),
      estimatedFee: money(estimatedFee),
      currency: BASE_CURRENCY,
      availableCities: row.availableCities,
      allowedDeliveryMethods: row.allowedDeliveryMethods,
      minOrderAmount: row.minOrderAmount !== null ? money(row.minOrderAmount) : null,
      maxOrderAmount: row.maxOrderAmount !== null ? money(row.maxOrderAmount) : null,
      requiresTransferProof: row.requiresTransferProof,
      autoMarkPaidOnDelivery: row.autoMarkPaidOnDelivery,
      sortOrder: row.sortOrder,
    };
  }

  private toAdminMethod(row: PaymentMethodConfig & { _count?: { orders: number; payments: number } }) {
    const ordersCount = row._count?.orders ?? 0;
    const paymentsCount = row._count?.payments ?? 0;
    const totalReferences = ordersCount + paymentsCount;
    const isArchived = row.deletedAt !== null;
    const isCustomerAvailable = row.isActive && !isArchived;
    const status = isArchived ? 'ARCHIVED' : row.isActive ? 'ACTIVE' : 'DISABLED';

    const { _count: _, ...rest } = row;
    return {
      ...rest,
      feeValue: money(row.feeValue),
      minOrderAmount: row.minOrderAmount !== null ? money(row.minOrderAmount) : null,
      maxOrderAmount: row.maxOrderAmount !== null ? money(row.maxOrderAmount) : null,
      currency: BASE_CURRENCY,
      accountIdentifier: primaryAccountIdentifier(row),
      status,
      isArchived,
      isCustomerAvailable,
      ordersCount,
      paymentsCount,
      totalReferences,
      canHardDelete: totalReferences === 0,
    };
  }

  // ---------------------------------------------------------------- public / customer
  listCustomerMethods(q: PublicPaymentMethodQueryDto, lang: Lang) {
    const cityKey = (q.city ?? '').trim().toLowerCase();
    const deliveryKey = q.deliveryMethod ?? '';
    const amountKey = q.orderAmount ?? '';
    const cacheKey = `${CacheKeys.paymentMethods}public:${lang}:${cityKey}:${deliveryKey}:${amountKey}`;

    return this.cache.wrap(cacheKey, 300, async () => {
      const rows = await this.prisma.paymentMethodConfig.findMany({
        where: { isActive: true, deletedAt: null },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      const orderAmount = q.orderAmount ? round2(q.orderAmount) : null;
      return rows
        .filter((row) => checkMethodAvailability(row, { city: q.city, deliveryMethod: q.deliveryMethod, orderAmount }).available)
        .map((row) => this.toPublicMethod(row, lang, orderAmount));
    });
  }

  async getCustomerMethod(id: string, lang: Lang) {
    const row = await this.prisma.paymentMethodConfig.findFirst({
      where: { id, isActive: true, deletedAt: null },
    });
    if (!row) throw new NotFoundException('Payment method not found');
    return this.toPublicMethod(row, lang);
  }

  async validateForCustomer(dto: ValidatePaymentMethodDto, lang: Lang) {
    const row = await this.prisma.paymentMethodConfig.findUnique({ where: { id: dto.paymentMethodId } });
    if (!row) throw new BadRequestException('Selected payment method was not found');

    const orderAmount = dto.orderAmount ? round2(dto.orderAmount) : null;
    const check = checkMethodAvailability(row, {
      city: dto.city,
      deliveryMethod: dto.deliveryMethod,
      orderAmount,
    });
    if (!check.available) {
      throw new BadRequestException(check.message);
    }

    const fee = computePaymentFee(row.feeType, row.feeValue, orderAmount);
    return {
      valid: true,
      currency: BASE_CURRENCY,
      paymentFee: money(fee),
      method: this.toPublicMethod(row, lang, orderAmount),
    };
  }

  // ---------------------------------------------------------------- checkout & payments resolution
  /**
   * Authoritative server-side enforcement for checkout.
   * Rejects disabled, archived, city-ineligible, delivery-incompatible, or out-of-range payment methods.
   */
  async resolveForCheckout(
    input: {
      paymentMethodId?: string | null;
      legacyPaymentMethod?: PaymentMethod | null;
      city?: string | null;
      deliveryMethod?: DeliveryMethod | null;
      orderAmount: Prisma.Decimal;
    },
    db: PaymentMethodDbClient = this.prisma,
  ): Promise<CheckoutPaymentResolution> {
    if (input.paymentMethodId) {
      const row = await db.paymentMethodConfig.findUnique({ where: { id: input.paymentMethodId } });
      if (!row) throw new BadRequestException('Selected payment method was not found');

      const check = checkMethodAvailability(row, {
        city: input.city,
        deliveryMethod: input.deliveryMethod,
        orderAmount: input.orderAmount,
      });
      if (!check.available) throw new BadRequestException(check.message);

      const paymentFee = computePaymentFee(row.feeType, row.feeValue, input.orderAmount);
      return {
        paymentMethodId: row.id,
        legacyMethod: mapTypeToLegacyMethod(row.type, row.legacyMethod),
        paymentFee,
        snapshot: buildPaymentMethodSnapshot(row, paymentFee, BASE_CURRENCY),
      };
    }

    // Legacy compatibility: resolve by legacy PaymentMethod enum if client has not sent paymentMethodId yet
    const requestedEnum = input.legacyPaymentMethod ?? PaymentMethod.CASH_ON_DELIVERY;
    const matchedRows = await db.paymentMethodConfig.findMany({
      where: { legacyMethod: requestedEnum },
      orderBy: [{ deletedAt: 'asc' }, { isActive: 'desc' }, { sortOrder: 'asc' }],
    });

    if (matchedRows.length > 0) {
      // Pick the first active non-archived match if multiple exist; otherwise enforce rejection on the disabled/archived row.
      const candidate = matchedRows.find((r) => r.deletedAt === null && r.isActive) ?? matchedRows[0];
      const check = checkMethodAvailability(candidate, {
        city: input.city,
        deliveryMethod: input.deliveryMethod,
        orderAmount: input.orderAmount,
      });
      if (!check.available) throw new BadRequestException(check.message);

      const paymentFee = computePaymentFee(candidate.feeType, candidate.feeValue, input.orderAmount);
      return {
        paymentMethodId: candidate.id,
        legacyMethod: mapTypeToLegacyMethod(candidate.type, candidate.legacyMethod),
        paymentFee,
        snapshot: buildPaymentMethodSnapshot(candidate, paymentFee, BASE_CURRENCY),
      };
    }

    // If dynamic payment methods exist in DB, reject unconfigured legacy enum methods strictly
    const totalConfigured = await db.paymentMethodConfig.count();
    if (totalConfigured > 0) {
      throw new BadRequestException('Selected payment method is not available');
    }

    // Fallback only when table is completely unseeded (e.g. legacy pre-seed tests)
    return {
      paymentMethodId: null,
      legacyMethod: requestedEnum,
      paymentFee: D(0),
      snapshot: buildLegacyFallbackSnapshot(requestedEnum, BASE_CURRENCY),
    };
  }

  /** Resolves a payment method reference & snapshot for admin manual payment recording. */
  async resolveForAdminPayment(
    input: {
      paymentMethodId?: string | null;
      legacyMethod?: PaymentMethod | null;
      orderPaymentMethodId?: string | null;
      orderPaymentMethod: PaymentMethod;
      orderPaymentMethodSnapshot?: Prisma.JsonValue | null;
      currency: string;
    },
    db: PaymentMethodDbClient = this.prisma,
  ): Promise<{ paymentMethodId: string | null; method: PaymentMethod; snapshot: PaymentMethodSnapshot }> {
    if (input.paymentMethodId) {
      const row = await db.paymentMethodConfig.findUnique({ where: { id: input.paymentMethodId } });
      if (!row) throw new BadRequestException('Selected payment method was not found');
      const isOrderOriginal = input.orderPaymentMethodId === row.id;
      if (!isOrderOriginal && (row.deletedAt !== null || !row.isActive)) {
        throw new BadRequestException('Selected payment method is disabled or archived');
      }
      return {
        paymentMethodId: row.id,
        method: mapTypeToLegacyMethod(row.type, row.legacyMethod),
        snapshot: buildPaymentMethodSnapshot(row, D(0), input.currency),
      };
    }

    const method = input.legacyMethod ?? input.orderPaymentMethod;
    if (method === input.orderPaymentMethod && input.orderPaymentMethodSnapshot && typeof input.orderPaymentMethodSnapshot === 'object') {
      return {
        paymentMethodId: input.orderPaymentMethodId ?? null,
        method,
        snapshot: {
          ...(input.orderPaymentMethodSnapshot as unknown as PaymentMethodSnapshot),
          snapshotAt: new Date().toISOString(),
        },
      };
    }

    const row = await db.paymentMethodConfig.findFirst({
      where: { legacyMethod: method, deletedAt: null },
      orderBy: [{ isActive: 'desc' }, { sortOrder: 'asc' }],
    });
    if (row) {
      return {
        paymentMethodId: row.id,
        method: mapTypeToLegacyMethod(row.type, row.legacyMethod),
        snapshot: buildPaymentMethodSnapshot(row, D(0), input.currency),
      };
    }
    return {
      paymentMethodId: null,
      method,
      snapshot: buildLegacyFallbackSnapshot(method, input.currency),
    };
  }

  // ---------------------------------------------------------------- admin CRUD & lifecycle
  async adminList(q: AdminPaymentMethodQueryDto) {
    const where: Prisma.PaymentMethodConfigWhereInput = {};

    if (q.type) where.type = q.type;

    if (q.status === 'ACTIVE') {
      where.deletedAt = null;
      where.isActive = true;
    } else if (q.status === 'DISABLED') {
      where.deletedAt = null;
      where.isActive = false;
    } else if (q.status === 'ARCHIVED') {
      where.deletedAt = { not: null };
    } else if (q.status === 'ALL' || q.includeArchived) {
      if (q.isActive !== undefined) where.isActive = q.isActive;
    } else {
      where.deletedAt = null;
      if (q.isActive !== undefined) where.isActive = q.isActive;
    }

    if (q.search) {
      where.OR = [
        { nameEn: { contains: q.search, mode: 'insensitive' } },
        { nameAr: { contains: q.search } },
        { code: { contains: q.search, mode: 'insensitive' } },
        { providerNameEn: { contains: q.search, mode: 'insensitive' } },
        { providerNameAr: { contains: q.search } },
        { beneficiaryName: { contains: q.search, mode: 'insensitive' } },
        { accountNumber: { contains: q.search, mode: 'insensitive' } },
        { walletNumber: { contains: q.search, mode: 'insensitive' } },
        { phoneNumber: { contains: q.search } },
      ];
    }

    const orderBy = orderByFrom(
      q.sortBy,
      q.sortOrder,
      ['sortOrder', 'nameEn', 'type', 'createdAt', 'updatedAt'],
      { sortOrder: 'asc' },
    );

    // City filter requires case-insensitive matching against String[] (and empty availableCities = all cities)
    if (q.city) {
      const normalizedCity = q.city.trim().toLowerCase();
      const allMatching = await this.prisma.paymentMethodConfig.findMany({
        where,
        include: { _count: { select: { orders: true, payments: true } } },
        orderBy,
      });
      const filtered = allMatching.filter(
        (r) => r.availableCities.length === 0 || r.availableCities.some((c) => c.trim().toLowerCase() === normalizedCity),
      );
      const { skip, take } = pageArgs(q.page, q.limit);
      const slice = filtered.slice(skip, skip + take);
      return paginated(slice.map((r) => this.toAdminMethod(r)), filtered.length, q.page, q.limit);
    }

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.paymentMethodConfig.findMany({
        where,
        include: { _count: { select: { orders: true, payments: true } } },
        orderBy,
        ...pageArgs(q.page, q.limit),
      }),
      this.prisma.paymentMethodConfig.count({ where }),
    ]);

    return paginated(rows.map((r) => this.toAdminMethod(r)), total, q.page, q.limit);
  }

  async adminGet(id: string) {
    const row = await this.prisma.paymentMethodConfig.findUnique({
      where: { id },
      include: { _count: { select: { orders: true, payments: true } } },
    });
    if (!row) throw new NotFoundException('Payment method not found');
    return this.toAdminMethod(row);
  }

  async adminCreate(dto: CreatePaymentMethodDto) {
    const feeType = dto.feeType ?? PaymentFeeType.NONE;
    const feeValue = feeType === PaymentFeeType.NONE ? D(0) : round2(dto.feeValue ?? '0.00');
    const minOrderAmount = dto.minOrderAmount ? round2(dto.minOrderAmount) : null;
    const maxOrderAmount = dto.maxOrderAmount ? round2(dto.maxOrderAmount) : null;

    this.validateFeeAndBounds({ feeType, feeValue, minOrderAmount, maxOrderAmount });

    const code = await this.resolveUniqueCode(dto.code, dto.nameEn);
    const sortOrder = dto.sortOrder ?? (await this.prisma.paymentMethodConfig.count({ where: { deletedAt: null } }));
    const autoMarkPaidOnDelivery = dto.autoMarkPaidOnDelivery ?? dto.type === PaymentMethodType.CASH;

    const created = await this.prisma.paymentMethodConfig.create({
      data: {
        code,
        type: dto.type,
        legacyMethod: null,
        nameEn: dto.nameEn,
        nameAr: dto.nameAr,
        providerNameEn: dto.providerNameEn ?? null,
        providerNameAr: dto.providerNameAr ?? null,
        descriptionEn: dto.descriptionEn ?? null,
        descriptionAr: dto.descriptionAr ?? null,
        instructionsEn: dto.instructionsEn ?? null,
        instructionsAr: dto.instructionsAr ?? null,
        logoUrl: dto.logoUrl ?? null,
        beneficiaryName: dto.beneficiaryName ?? null,
        accountNumber: dto.accountNumber ?? null,
        iban: dto.iban ?? null,
        walletNumber: dto.walletNumber ?? null,
        phoneNumber: dto.phoneNumber ?? null,
        transferDetailsEn: dto.transferDetailsEn ?? null,
        transferDetailsAr: dto.transferDetailsAr ?? null,
        feeType,
        feeValue,
        availableCities: dto.availableCities ?? [],
        allowedDeliveryMethods: dto.allowedDeliveryMethods ?? [],
        minOrderAmount,
        maxOrderAmount,
        requiresTransferProof: dto.requiresTransferProof ?? false,
        autoMarkPaidOnDelivery,
        isActive: dto.isActive ?? true,
        sortOrder,
      },
      include: { _count: { select: { orders: true, payments: true } } },
    });

    await this.invalidateCache();
    return this.toAdminMethod(created);
  }

  async adminUpdate(id: string, dto: UpdatePaymentMethodDto) {
    const existing = await this.prisma.paymentMethodConfig.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Payment method not found');
    if (existing.deletedAt !== null) {
      throw new BadRequestException('Restore this archived payment method before editing it');
    }

    const nextFeeType = dto.feeType ?? existing.feeType;
    const nextFeeValue =
      nextFeeType === PaymentFeeType.NONE
        ? D(0)
        : dto.feeValue !== undefined
          ? round2(dto.feeValue)
          : existing.feeValue;
    const nextMin =
      dto.minOrderAmount !== undefined
        ? dto.minOrderAmount === null || dto.minOrderAmount === ''
          ? null
          : round2(dto.minOrderAmount)
        : existing.minOrderAmount;
    const nextMax =
      dto.maxOrderAmount !== undefined
        ? dto.maxOrderAmount === null || dto.maxOrderAmount === ''
          ? null
          : round2(dto.maxOrderAmount)
        : existing.maxOrderAmount;

    this.validateFeeAndBounds({
      feeType: nextFeeType,
      feeValue: nextFeeValue,
      minOrderAmount: nextMin,
      maxOrderAmount: nextMax,
    });

    const nextCode =
      dto.code !== undefined && dto.code.trim().toLowerCase() !== existing.code
        ? await this.resolveUniqueCode(dto.code, dto.nameEn ?? existing.nameEn, id)
        : undefined;

    const updated = await this.prisma.paymentMethodConfig.update({
      where: { id },
      data: {
        ...(nextCode !== undefined ? { code: nextCode } : {}),
        ...(dto.type !== undefined ? { type: dto.type } : {}),
        ...(dto.nameEn !== undefined ? { nameEn: dto.nameEn } : {}),
        ...(dto.nameAr !== undefined ? { nameAr: dto.nameAr } : {}),
        ...(dto.providerNameEn !== undefined ? { providerNameEn: dto.providerNameEn } : {}),
        ...(dto.providerNameAr !== undefined ? { providerNameAr: dto.providerNameAr } : {}),
        ...(dto.descriptionEn !== undefined ? { descriptionEn: dto.descriptionEn } : {}),
        ...(dto.descriptionAr !== undefined ? { descriptionAr: dto.descriptionAr } : {}),
        ...(dto.instructionsEn !== undefined ? { instructionsEn: dto.instructionsEn } : {}),
        ...(dto.instructionsAr !== undefined ? { instructionsAr: dto.instructionsAr } : {}),
        ...(dto.logoUrl !== undefined ? { logoUrl: dto.logoUrl } : {}),
        ...(dto.beneficiaryName !== undefined ? { beneficiaryName: dto.beneficiaryName } : {}),
        ...(dto.accountNumber !== undefined ? { accountNumber: dto.accountNumber } : {}),
        ...(dto.iban !== undefined ? { iban: dto.iban } : {}),
        ...(dto.walletNumber !== undefined ? { walletNumber: dto.walletNumber } : {}),
        ...(dto.phoneNumber !== undefined ? { phoneNumber: dto.phoneNumber } : {}),
        ...(dto.transferDetailsEn !== undefined ? { transferDetailsEn: dto.transferDetailsEn } : {}),
        ...(dto.transferDetailsAr !== undefined ? { transferDetailsAr: dto.transferDetailsAr } : {}),
        ...(dto.feeType !== undefined || dto.feeValue !== undefined
          ? { feeType: nextFeeType, feeValue: nextFeeValue }
          : {}),
        ...(dto.availableCities !== undefined ? { availableCities: dto.availableCities } : {}),
        ...(dto.allowedDeliveryMethods !== undefined ? { allowedDeliveryMethods: dto.allowedDeliveryMethods } : {}),
        ...(dto.minOrderAmount !== undefined ? { minOrderAmount: nextMin } : {}),
        ...(dto.maxOrderAmount !== undefined ? { maxOrderAmount: nextMax } : {}),
        ...(dto.requiresTransferProof !== undefined ? { requiresTransferProof: dto.requiresTransferProof } : {}),
        ...(dto.autoMarkPaidOnDelivery !== undefined ? { autoMarkPaidOnDelivery: dto.autoMarkPaidOnDelivery } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      },
      include: { _count: { select: { orders: true, payments: true } } },
    });

    await this.invalidateCache();
    return this.toAdminMethod(updated);
  }

  async adminSetStatus(id: string, isActive: boolean) {
    const existing = await this.prisma.paymentMethodConfig.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Payment method not found');
    if (existing.deletedAt !== null) {
      throw new BadRequestException('Restore this archived payment method before changing its status');
    }
    const updated = await this.prisma.paymentMethodConfig.update({
      where: { id },
      data: { isActive },
      include: { _count: { select: { orders: true, payments: true } } },
    });
    await this.invalidateCache();
    return this.toAdminMethod(updated);
  }

  async adminRestore(id: string, activate = true) {
    const existing = await this.prisma.paymentMethodConfig.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Payment method not found');
    const updated = await this.prisma.paymentMethodConfig.update({
      where: { id },
      data: { deletedAt: null, isActive: activate },
      include: { _count: { select: { orders: true, payments: true } } },
    });
    await this.invalidateCache();
    return this.toAdminMethod(updated);
  }

  async adminReorder(dto: ReorderPaymentMethodsDto) {
    const updates: Array<{ id: string; sortOrder: number }> = dto.items?.length
      ? dto.items.map((item) => ({ id: item.id, sortOrder: item.sortOrder }))
      : dto.ids?.length
        ? dto.ids.map((id, idx) => ({ id, sortOrder: idx }))
        : [];

    if (!updates.length) {
      throw new BadRequestException('Provide "ids" or "items" to reorder payment methods');
    }

    const uniqueIds = [...new Set(updates.map((u) => u.id))];
    const found = await this.prisma.paymentMethodConfig.findMany({
      where: { id: { in: uniqueIds }, deletedAt: null },
      select: { id: true },
    });
    if (found.length !== uniqueIds.length) {
      throw new BadRequestException('One or more payment methods were not found or are archived');
    }

    await this.prisma.$transaction(
      updates.map((u) =>
        this.prisma.paymentMethodConfig.update({
          where: { id: u.id },
          data: { sortOrder: u.sortOrder },
        }),
      ),
    );

    await this.invalidateCache();
    const ordered = await this.prisma.paymentMethodConfig.findMany({
      where: { deletedAt: null },
      include: { _count: { select: { orders: true, payments: true } } },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return ordered.map((r) => this.toAdminMethod(r));
  }

  async adminDelete(id: string) {
    const existing = await this.prisma.paymentMethodConfig.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Payment method not found');
    if (existing.deletedAt !== null) {
      throw new BadRequestException('Payment method is already archived');
    }

    const [ordersCount, paymentsCount] = await Promise.all([
      this.prisma.order.count({ where: { paymentMethodId: id } }),
      this.prisma.payment.count({ where: { paymentMethodId: id } }),
    ]);

    const referenced = ordersCount > 0 || paymentsCount > 0;
    if (!referenced) {
      await this.prisma.paymentMethodConfig.delete({ where: { id } });
    } else {
      await this.prisma.paymentMethodConfig.update({
        where: { id },
        data: { deletedAt: new Date(), isActive: false },
      });
    }

    await this.invalidateCache();
    return {
      id,
      deleted: true,
      archived: referenced,
      permanent: !referenced,
      ordersCount,
      paymentsCount,
    };
  }
}
