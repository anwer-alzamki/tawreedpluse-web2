import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ActorType, Order, OrderStatus, PaymentMethod, PaymentStatus, Prisma, WholesaleQualificationStatus } from '@prisma/client';
import { randomInt } from 'crypto';
import { pick, type Lang } from '../../common/decorators';
import { D, money, round2 } from '../../common/utils/money';
import { orderByFrom, pageArgs, paginated } from '../../common/utils/pagination';
import { buildExport, type ExportFormat } from '../../common/utils/tabular';
import { PrismaService } from '../../database/prisma.service';
import { SettingsService, type StoreSettings } from '../app-content/settings.service';
import { CouponsService } from '../coupons/coupons.service';
import { DeliveryService, type DeliveryDbClient, type ResolvedDelivery } from '../delivery/delivery.service';
import type { ValidateDeliveryDto } from '../delivery/dto/delivery.dto';
import { InventoryService, type StockLine, type Tx } from '../inventory/inventory.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BASE_CURRENCY, formatRate } from '../currency/currency';
import { ExchangeRateService } from '../currency/exchange-rate.service';
import type { PaymentMethodSnapshot } from '../payment-methods/payment-methods.constants';
import { PaymentMethodsService } from '../payment-methods/payment-methods.service';
import { PRICED, originalUnitPrice, unitPrice } from '../products/pricing';
import type { ChangeOrderPickupPointDto, CreateOrderDto, OrderQueryDto, RecordPaymentDto, RefundOrderDto } from './dto/order.dto';
import { computeTotals, type CouponRule } from './order-pricing';
import { ORDER_DETAIL_INCLUDE, ORDER_LIST_INCLUDE, ORDER_TRANSITIONS, PICKUP_POINT_ORDER_SELECT, shapeOrderRow, type OrderDetailRow } from './order-selects';
import { GALLERY_IMAGE_WHERE } from '../products/beauty-studio';

interface Actor {
  type: ActorType;
  userId?: string;
}

interface TransitionOpts {
  note?: string;
  trackingNumber?: string;
  restock?: boolean;
}

const STATUS_TEXT: Record<OrderStatus, { en: string; ar: string }> = {
  PENDING: { en: 'has been received', ar: 'تم استلامه' },
  CONFIRMED: { en: 'has been confirmed', ar: 'تم تأكيده' },
  PROCESSING: { en: 'is being prepared', ar: 'قيد التجهيز' },
  SHIPPED: { en: 'has been shipped', ar: 'تم شحنه' },
  DELIVERED: { en: 'has been delivered', ar: 'تم توصيله' },
  CANCELLED: { en: 'has been cancelled', ar: 'تم إلغاؤه' },
  RETURNED: { en: 'has been returned', ar: 'تم إرجاعه' },
};

/**
 * Order lifecycle. Stock is only ever changed through InventoryService:
 *   create → reserve · CONFIRMED → deduct · CANCELLED → release/restock · RETURNED → restock.
 */
@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly coupons: CouponsService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly rates: ExchangeRateService,
    private readonly delivery: DeliveryService,
    private readonly paymentMethods: PaymentMethodsService,
  ) {}

  // ---------------------------------------------------------------- queries
  private where(q: OrderQueryDto): Prisma.OrderWhereInput {
    const placedAt: Prisma.DateTimeFilter = {};
    if (q.from) placedAt.gte = dayStart(q.from);
    if (q.to) placedAt.lte = dayEnd(q.to);
    return {
      ...(q.status ? { status: q.status } : {}),
      ...(q.paymentStatus ? { paymentStatus: q.paymentStatus } : {}),
      ...(q.paymentMethod ? { paymentMethod: q.paymentMethod } : {}),
      ...(q.paymentMethodId ? { paymentMethodId: q.paymentMethodId } : {}),
      ...(q.deliveryMethod ? { deliveryMethod: q.deliveryMethod } : {}),
      ...(q.customerId ? { customerId: q.customerId } : {}),
      ...(q.from || q.to ? { placedAt } : {}),
      ...(q.search
        ? (() => {
            const digits = q.search.trim().replace(/[\s\-().]/g, '').replace(/^00/, '').replace(/^\+/, '');
            const phoneCandidates = new Set<string>([q.search]);
            if (/^\d{7,15}$/.test(digits)) {
              phoneCandidates.add(digits);
              phoneCandidates.add(`+${digits}`);
              phoneCandidates.add(`00${digits}`);
              if (digits.startsWith('967') && digits.length === 12) {
                phoneCandidates.add(digits.slice(3));
              } else if (digits.length === 9 && digits.startsWith('7')) {
                phoneCandidates.add(`+967${digits}`);
                phoneCandidates.add(`967${digits}`);
              }
            }
            return {
              OR: [
                { orderNumber: { contains: q.search, mode: 'insensitive' } },
                { customer: { fullName: { contains: q.search, mode: 'insensitive' } } },
                { customer: { email: { contains: q.search, mode: 'insensitive' } } },
                ...Array.from(phoneCandidates).map((p) => ({ customer: { phone: { contains: p } } })),
                { trackingNumber: { contains: q.search, mode: 'insensitive' } },
              ],
            };
          })()
        : {}),
    };
  }

  async list(q: OrderQueryDto) {
    const where = this.where(q);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({
        where,
        include: ORDER_LIST_INCLUDE,
        orderBy: orderByFrom(q.sortBy, q.sortOrder, ['placedAt', 'totalAmount', 'orderNumber', 'status', 'updatedAt'], { placedAt: 'desc' }),
        ...pageArgs(q.page, q.limit),
      }),
      this.prisma.order.count({ where }),
    ]);
    return paginated(rows.map(shapeOrderRow), total, q.page, q.limit);
  }

  async get(id: string) {
    const o = await this.prisma.order.findUnique({ where: { id }, include: ORDER_DETAIL_INCLUDE });
    if (!o) throw new NotFoundException('Order not found');
    return this.shapeDetail(o);
  }

  private shapeDetail(o: OrderDetailRow) {
    return {
      ...o,
      deliveryDetails: o.shippingAddress,
      exchangeRate: formatRate(o.exchangeRate), // rate is 4 dp; the default Decimal JSON is 2-dp money
      itemCount: o.items.reduce((n, i) => n + i.quantity, 0),
      balanceDue: money(Prisma.Decimal.max(0, D(o.totalAmount).minus(o.paidAmount).plus(o.refundedAmount))),
      allowedTransitions: ORDER_TRANSITIONS[o.status],
    };
  }

  async invoice(id: string) {
    const [order, store, contact] = await Promise.all([
      this.get(id),
      this.settings.getStore(),
      this.prisma.appSetting.findUnique({ where: { key: 'CONTACT_INFO' } }),
    ]);
    return { order, store, contact: (contact?.value as Record<string, unknown> | undefined) ?? {} };
  }

  async export(q: OrderQueryDto, format: ExportFormat) {
    const rows = await this.prisma.order.findMany({ where: this.where(q), include: ORDER_LIST_INCLUDE, orderBy: { placedAt: 'desc' }, take: 50_000 });
    return buildExport(
      rows,
      [
        { header: 'Order #', value: (o) => o.orderNumber, width: 20 },
        { header: 'Placed at', value: (o) => o.placedAt, width: 20 },
        { header: 'Customer', value: (o) => o.customer.fullName, width: 24 },
        { header: 'Email', value: (o) => o.customer.email ?? '', width: 26 },
        { header: 'Phone', value: (o) => o.customer.phone, width: 16 },
        { header: 'Status', value: (o) => o.status },
        { header: 'Payment status', value: (o) => o.paymentStatus },
        { header: 'Payment method', value: (o) => (o.paymentMethodSnapshot as PaymentMethodSnapshot | null)?.nameEn ?? o.paymentMethod },
        { header: 'Payment fee', value: (o) => money(o.paymentFeeSnapshot) },
        { header: 'Delivery method', value: (o) => o.deliveryMethod },
        { header: 'Items', value: (o) => o._count.items },
        { header: 'Subtotal', value: (o) => money(o.subtotal) },
        { header: 'Discount', value: (o) => money(o.discountAmount) },
        { header: 'Delivery fee', value: (o) => money(o.deliveryFeeSnapshot) },
        { header: 'Shipping', value: (o) => money(o.shippingFee) },
        { header: 'VAT', value: (o) => money(o.taxAmount) },
        { header: 'Total', value: (o) => money(o.totalAmount) },
        { header: 'Paid', value: (o) => money(o.paidAmount) },
        { header: 'Refunded', value: (o) => money(o.refundedAmount) },
        { header: 'Coupon', value: (o) => o.couponCode },
        { header: 'Tracking #', value: (o) => o.trackingNumber },
      ],
      format,
      'orders',
    );
  }

  // ---------------------------------------------------------------- lifecycle
  /** Applies a status transition inside one transaction, then notifies the customer. */
  async changeStatus(id: string, to: OrderStatus, actor: Actor, opts: TransitionOpts = {}) {
    const order = await this.inventory.transaction(async (tx) => {
      const current = await this.lockOrder(tx, id);
      await this.applyTransition(tx, current, to, actor, opts);
      return current;
    });
    await this.notifyStatus(order, to);
    return this.get(id);
  }

  async cancel(id: string, reason: string, actor: Actor) {
    return this.changeStatus(id, 'CANCELLED', actor, { note: reason });
  }

  async updateNotes(id: string, dto: { adminNotes?: string; trackingNumber?: string }) {
    await this.get(id);
    await this.prisma.order.update({ where: { id }, data: { adminNotes: dto.adminNotes, trackingNumber: dto.trackingNumber } });
    return this.get(id);
  }

  async recordPayment(id: string, dto: RecordPaymentDto, userId: string) {
    const amount = round2(dto.amount);
    if (amount.lessThanOrEqualTo(0)) throw new BadRequestException('Payment amount must be greater than 0');
    return this.inventory.transaction(async (tx) => {
      const o = await this.lockOrder(tx, id);
      if (o.status === 'CANCELLED') throw new BadRequestException('Cannot record a payment on a cancelled order');
      const outstanding = D(o.totalAmount).minus(o.paidAmount).plus(o.refundedAmount);
      if (amount.greaterThan(outstanding)) {
        throw new BadRequestException(`Payment exceeds the balance due (${money(Prisma.Decimal.max(0, outstanding))})`);
      }
      if (dto.transactionRef && (await tx.payment.findUnique({ where: { transactionRef: dto.transactionRef } }))) {
        throw new BadRequestException('A payment with this transaction reference already exists');
      }
      const resolvedPayment = await this.paymentMethods.resolveForAdminPayment(
        {
          paymentMethodId: dto.paymentMethodId,
          legacyMethod: dto.method,
          orderPaymentMethodId: o.paymentMethodId,
          orderPaymentMethod: o.paymentMethod,
          orderPaymentMethodSnapshot: o.paymentMethodSnapshot,
          currency: o.currency,
        },
        tx,
      );
      const payment = await tx.payment.create({
        data: {
          orderId: id,
          type: 'CHARGE',
          method: resolvedPayment.method,
          paymentMethodId: resolvedPayment.paymentMethodId,
          paymentMethodSnapshot: resolvedPayment.snapshot as unknown as Prisma.InputJsonValue,
          amount,
          currency: o.currency,
          transactionRef: dto.transactionRef,
          notes: dto.notes,
          recordedById: userId,
          gateway: 'MANUAL',
        },
        include: { recordedBy: { select: { id: true, fullName: true } } },
      });
      const paid = D(o.paidAmount).plus(amount);
      await tx.order.update({
        where: { id },
        data: { paidAmount: paid, paymentStatus: paymentStatusOf(o.totalAmount, paid, o.refundedAmount) },
      });
      return payment;
    });
  }

  async refund(id: string, dto: RefundOrderDto, userId: string) {
    const amount = round2(dto.amount);
    const markReturned = dto.markReturned ?? false;
    if (amount.isZero() && !markReturned) throw new BadRequestException('Refund amount must be greater than 0');
    const order = await this.inventory.transaction(async (tx) => {
      const o = await this.lockOrder(tx, id);
      const refundable = D(o.paidAmount).minus(o.refundedAmount);
      if (amount.greaterThan(refundable)) {
        throw new BadRequestException(`Refund exceeds the refundable amount (${money(Prisma.Decimal.max(0, refundable))})`);
      }
      if (markReturned && !ORDER_TRANSITIONS[o.status].includes('RETURNED')) {
        throw new BadRequestException(`Only shipped or delivered orders can be returned (current status ${o.status})`);
      }
      if (amount.greaterThan(0)) {
        await tx.payment.create({
          data: {
            orderId: id,
            type: 'REFUND',
            method: o.paymentMethod,
            paymentMethodId: o.paymentMethodId,
            paymentMethodSnapshot: o.paymentMethodSnapshot ?? undefined,
            amount,
            currency: o.currency,
            notes: dto.reason,
            recordedById: userId,
            gateway: 'MANUAL',
          },
        });
        const refunded = D(o.refundedAmount).plus(amount);
        await tx.order.update({
          where: { id },
          data: { refundedAmount: refunded, paymentStatus: paymentStatusOf(o.totalAmount, o.paidAmount, refunded) },
        });
        o.refundedAmount = refunded;
      }
      if (markReturned) {
        await this.applyTransition(tx, o, 'RETURNED', { type: 'ADMIN', userId }, { note: dto.reason, restock: dto.restock ?? true });
      } else {
        await tx.orderStatusHistory.create({
          data: { orderId: id, fromStatus: o.status, toStatus: o.status, note: `Refund ${money(amount)}: ${dto.reason}`, actorType: 'ADMIN', changedById: userId },
        });
      }
      return o;
    });
    if (markReturned) await this.notifyStatus(order, 'RETURNED');
    return this.get(id);
  }

  private async lockOrder(tx: Tx, id: string): Promise<Order> {
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} FOR UPDATE`;
    const o = await tx.order.findUnique({ where: { id } });
    if (!o) throw new NotFoundException('Order not found');
    return o;
  }

  private async applyTransition(tx: Tx, o: Order, to: OrderStatus, actor: Actor, opts: TransitionOpts) {
    if (o.status === to) throw new BadRequestException(`Order is already ${to}`);
    if (!ORDER_TRANSITIONS[o.status].includes(to)) {
      throw new BadRequestException(`Cannot change order status from ${o.status} to ${to}`);
    }
    if (to === 'CANCELLED' && !opts.note?.trim()) throw new BadRequestException('A cancellation reason is required');

    const items = await tx.orderItem.findMany({ where: { orderId: o.id } });
    const lines: StockLine[] = items.map((i) => ({ productId: i.productId, variantId: i.variantId, quantity: i.quantity }));
    const ref = { orderId: o.id, orderNumber: o.orderNumber, userId: actor.userId };
    const now = new Date();
    const data: Prisma.OrderUpdateInput = { status: to };

    switch (to) {
      case 'CONFIRMED':
        if (o.stockState === 'RESERVED') await this.inventory.commitReservation(tx, lines, ref);
        data.stockState = 'DEDUCTED';
        data.confirmedAt = now;
        break;
      case 'PROCESSING':
        break;
      case 'SHIPPED':
        data.shippedAt = now;
        if (opts.trackingNumber) data.trackingNumber = opts.trackingNumber;
        break;
      case 'DELIVERED': {
        data.deliveredAt = now;
        // Auto-collect on delivery based on immutable payment method snapshot (falls back to legacy enum only for pre-snapshot rows).
        const due = D(o.totalAmount).minus(o.paidAmount).plus(o.refundedAmount);
        const pmSnap = o.paymentMethodSnapshot as PaymentMethodSnapshot | null;
        const autoCollectOnDelivery =
          pmSnap && typeof pmSnap.autoMarkPaidOnDelivery === 'boolean'
            ? pmSnap.autoMarkPaidOnDelivery
            : o.paymentMethod === PaymentMethod.CASH_ON_DELIVERY;
        if (autoCollectOnDelivery && due.greaterThan(0)) {
          await tx.payment.create({
            data: {
              orderId: o.id,
              type: 'CHARGE',
              method: o.paymentMethod,
              paymentMethodId: o.paymentMethodId,
              paymentMethodSnapshot: o.paymentMethodSnapshot ?? undefined,
              amount: due,
              currency: o.currency,
              notes: 'Collected on delivery',
              recordedById: actor.userId,
              gateway: 'COD',
            },
          });
          const paid = D(o.paidAmount).plus(due);
          data.paidAmount = paid;
          data.paymentStatus = paymentStatusOf(o.totalAmount, paid, o.refundedAmount);
        }
        await tx.customer.update({ where: { id: o.customerId }, data: { totalSpend: { increment: o.totalAmount } } });
        for (const i of items) await tx.product.update({ where: { id: i.productId }, data: { soldCount: { increment: i.quantity } } });
        break;
      }
      case 'CANCELLED':
        if (o.stockState === 'RESERVED') await this.inventory.release(tx, lines);
        else if (o.stockState === 'DEDUCTED') await this.inventory.restock(tx, lines, 'CANCELLATION_RESTOCK', ref);
        data.stockState = 'RELEASED';
        data.cancelledAt = now;
        data.cancellationReason = opts.note;
        await this.coupons.revert(tx, o.id);
        await tx.$executeRaw`UPDATE customers SET "orderCount" = GREATEST(0, "orderCount" - 1) WHERE id = ${o.customerId}`;
        break;
      case 'RETURNED':
        if (o.stockState === 'DEDUCTED' && opts.restock !== false) await this.inventory.restock(tx, lines, 'RETURN_RESTOCK', ref);
        data.stockState = 'RELEASED';
        data.returnedAt = now;
        if (o.status === 'DELIVERED') {
          await tx.$executeRaw`UPDATE customers SET "totalSpend" = GREATEST(0, "totalSpend" - ${o.totalAmount}) WHERE id = ${o.customerId}`;
          for (const i of items) {
            await tx.$executeRaw`UPDATE products SET "soldCount" = GREATEST(0, "soldCount" - ${i.quantity}) WHERE id = ${i.productId}`;
          }
        }
        break;
      default:
        throw new BadRequestException(`Unsupported status ${to}`);
    }

    await tx.order.update({ where: { id: o.id }, data });
    const restockNote = to === 'RETURNED' && opts.restock === false ? ' (not restocked — damaged)' : '';
    await tx.orderStatusHistory.create({
      data: {
        orderId: o.id,
        fromStatus: o.status,
        toStatus: to,
        note: opts.note ? `${opts.note}${restockNote}` : restockNote.trim() || null,
        actorType: actor.type,
        changedById: actor.userId,
      },
    });
  }

  private async notifyStatus(o: Pick<Order, 'id' | 'orderNumber' | 'customerId'>, status: OrderStatus) {
    const t = STATUS_TEXT[status];
    try {
      await this.notifications.notifyCustomer(o.customerId, {
        type: 'ORDER_STATUS',
        titleEn: `Order ${o.orderNumber}`,
        titleAr: `الطلب ${o.orderNumber}`,
        bodyEn: `Your order ${o.orderNumber} ${t.en}.`,
        bodyAr: `طلبك رقم ${o.orderNumber} ${t.ar}.`,
        data: { orderId: o.id, orderNumber: o.orderNumber, status },
      });
    } catch (e) {
      this.logger.warn(`Order notification failed for ${o.orderNumber}: ${(e as Error).message}`);
    }
  }

  // ---------------------------------------------------------------- checkout (mobile)
  private async resolveCheckoutLines(
    db: DeliveryDbClient,
    requested: { productId: string; variantId: string | null; quantity: number }[],
    store: StoreSettings,
    lang: Lang,
  ) {
    const products = await db.product.findMany({
      where: { id: { in: [...new Set(requested.map((r) => r.productId))] }, deletedAt: null, status: 'ACTIVE', category: { isActive: true }, ...PRICED },
      include: {
        variants: { where: { isActive: true } },
        images: { where: GALLERY_IMAGE_WHERE, orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], take: 1, select: { url: true } },
      },
    });
    const pMap = new Map(products.map((p) => [p.id, p]));
    return requested.map((r) => {
      const p = pMap.get(r.productId);
      if (!p) throw new BadRequestException('Some items in your order are no longer available');
      if (r.quantity > store.maxQuantityPerItem) throw new BadRequestException(`You can order at most ${store.maxQuantityPerItem} of ${p.nameEn}`);
      const v = r.variantId ? p.variants.find((x) => x.id === r.variantId) : null;
      if (r.variantId && !v) throw new BadRequestException(`The selected option of ${p.nameEn} is no longer available`);
      if (!r.variantId && p.variants.length) throw new BadRequestException(`Please choose an option for ${p.nameEn}`);
      const price = unitPrice(p, v);
      return {
        productId: p.id,
        variantId: v?.id ?? null,
        quantity: r.quantity,
        productNameEn: p.nameEn,
        productNameAr: p.nameAr,
        variantTitle: v ? pick(lang, v.titleEn, v.titleAr) : null,
        sku: v?.sku ?? p.sku,
        imageUrl: p.images[0]?.url ?? null,
        unitPrice: price,
        costPrice: round2(D(p.purchasePriceYER)),
        totalPrice: round2(price.times(r.quantity)),
        originalUnitPrice: originalUnitPrice(p, v),
        originalCurrency: p.currency,
      };
    });
  }

  private computeOrderTotalsForDelivery(
    lines: { unitPrice: Prisma.Decimal; quantity: number }[],
    store: StoreSettings,
    coupon: CouponRule | null | undefined,
    resolved: ResolvedDelivery,
    paymentFee?: Prisma.Decimal | null,
  ) {
    return resolved.legacyAddressMode
      ? computeTotals(lines, { ...store, defaultShippingFee: money(resolved.deliveryFee) }, coupon, undefined, paymentFee)
      : computeTotals(lines, store, coupon, resolved.deliveryFee, paymentFee);
  }

  private async assertWholesaleEligible(customerId: string) {
    const c = await this.prisma.customer?.findUnique?.({
      where: { id: customerId },
      select: { status: true, deletedAt: true, qualificationStatus: true },
    });
    if (!c) return;
    if (c.deletedAt || c.status !== 'ACTIVE') {
      throw new ForbiddenException('Customer account is suspended or inactive');
    }
    if (c.qualificationStatus && c.qualificationStatus !== WholesaleQualificationStatus.ELIGIBLE) {
      throw new ForbiddenException('Wholesale qualification is required before placing orders');
    }
  }

  async validateDelivery(customerId: string, dto: ValidateDeliveryDto, lang: Lang) {
    await this.assertWholesaleEligible(customerId);
    const [resolved, store] = await Promise.all([
      this.delivery.resolveDeliverySelection(customerId, dto, this.prisma, lang),
      this.settings.getStore(),
    ]);
    const requested = dto.items?.length
      ? dto.items.map((i) => ({ productId: i.productId, variantId: i.variantId ?? null, quantity: i.quantity }))
      : await this.prisma.cartItem.findMany({ where: { customerId, product: PRICED }, select: { productId: true, variantId: true, quantity: true } });

    if (!requested.length) {
      return {
        valid: true,
        deliveryMethod: resolved.deliveryMethod,
        currency: BASE_CURRENCY,
        deliveryFee: money(resolved.deliveryFee),
        deliveryDetails: resolved.deliveryDetails,
        pickupPoint: resolved.pickupPoint,
        summary: null,
      };
    }

    const lines = await this.resolveCheckoutLines(this.prisma, requested, store, lang);
    const subtotal = round2(lines.reduce((s, l) => s.plus(l.totalPrice), D(0)));
    const applied = dto.couponCode ? await this.coupons.evaluate(dto.couponCode, customerId, subtotal) : null;
    const totals = this.computeOrderTotalsForDelivery(lines, store, applied?.coupon ?? null, resolved);

    return {
      valid: true,
      deliveryMethod: resolved.deliveryMethod,
      currency: BASE_CURRENCY,
      deliveryFee: money(totals.shippingFee),
      deliveryDetails: resolved.deliveryDetails,
      pickupPoint: resolved.pickupPoint,
      summary: {
        itemCount: lines.reduce((n, l) => n + l.quantity, 0),
        subtotal: money(totals.subtotal),
        discountAmount: money(totals.discountAmount),
        deliveryFee: money(totals.shippingFee),
        shippingFee: money(totals.shippingFee),
        taxAmount: money(totals.taxAmount),
        taxRatePercent: store.taxRatePercent,
        totalAmount: money(totals.totalAmount),
        currency: BASE_CURRENCY,
      },
    };
  }

  async create(
    customerId: string,
    dto: CreateOrderDto,
    lang: Lang,
    opts?: { idempotencyKey?: string; auditEntityType?: string; auditMetadata?: Record<string, unknown> },
  ) {
    await this.assertWholesaleEligible(customerId);
    const idempotencyKey = opts?.idempotencyKey?.trim() || undefined;
    if (idempotencyKey) {
      const existing = await this.prisma.order.findFirst({ where: { idempotencyKey, customerId }, select: { id: true } });
      if (existing) return this.customerOrder(customerId, existing.id);
    }
    const store = await this.settings.getStore();
    const fromCart = !dto.items?.length;
    const requested = fromCart
      ? await this.prisma.cartItem.findMany({ where: { customerId, product: PRICED }, select: { productId: true, variantId: true, quantity: true } })
      : dto.items!.map((i) => ({ productId: i.productId, variantId: i.variantId ?? null, quantity: i.quantity }));
    if (!requested.length) throw new BadRequestException('Your cart is empty');

    let order: Order;
    try {
      order = await this.inventory.transaction(async (tx) => {
        if (idempotencyKey) {
          const existingInTx = await tx.order.findFirst({ where: { idempotencyKey, customerId } });
          if (existingInTx) return existingInTx;
        }
        const resolved = await this.delivery.resolveDeliverySelection(customerId, dto, tx, lang);
        // Prices are read after the shared rate lock: a concurrent rate change either committed before
        // (we read its prices) or waits for this order. Every amount below comes from the database YER
        // columns; nothing price-related is taken from the request.
        const sarRate = await this.rates.lockedRate(tx);
        const lines = await this.resolveCheckoutLines(tx, requested, store, lang);

        await this.inventory.reserve(tx, lines);

        const subtotal = round2(lines.reduce((s, l) => s.plus(l.totalPrice), D(0)));
        const applied = dto.couponCode ? await this.coupons.evaluate(dto.couponCode, customerId, subtotal, tx) : null;
        const baseAfterDiscount = round2(subtotal.minus(applied?.discount ?? D(0)));
        const deliveryCity = typeof resolved.deliveryDetails.city === 'string' ? resolved.deliveryDetails.city : null;
        const resolvedPayment = await this.paymentMethods.resolveForCheckout(
          {
            paymentMethodId: dto.paymentMethodId,
            legacyPaymentMethod: dto.paymentMethod,
            city: deliveryCity,
            deliveryMethod: resolved.deliveryMethod,
            orderAmount: baseAfterDiscount,
          },
          tx,
        );
        const totals = this.computeOrderTotalsForDelivery(
          lines,
          store,
          applied?.coupon ?? null,
          resolved,
          resolvedPayment.paymentFee,
        );

        const created = await tx.order.create({
          data: {
            orderNumber: await this.nextOrderNumber(tx),
            customerId,
            status: 'PENDING',
            stockState: 'RESERVED',
            deliveryMethod: resolved.deliveryMethod,
            pickupPointId: resolved.pickupPointId,
            ...totals,
            deliveryFeeSnapshot: totals.shippingFee,
            paymentFeeSnapshot: resolvedPayment.paymentFee,
            currency: BASE_CURRENCY,
            exchangeRate: sarRate,
            couponCode: applied?.coupon.code,
            paymentMethod: resolvedPayment.legacyMethod,
            paymentMethodId: resolvedPayment.paymentMethodId,
            paymentMethodSnapshot: resolvedPayment.snapshot as unknown as Prisma.InputJsonValue,
            paymentStatus: 'UNPAID',
            idempotencyKey,
            customerNotes: dto.notes ?? undefined,
            shippingAddress: resolved.shippingAddressSnapshot,
            deliveryMethodSnapshot: resolved.deliveryMethodSnapshot,
            items: { create: lines },
            statusHistory: { create: { toStatus: 'PENDING', actorType: 'CUSTOMER', note: 'Order placed' } },
          },
        });
        if (applied) await this.coupons.redeem(tx, applied.coupon.id, customerId, created.id, totals.discountAmount);
        await tx.customer.update({ where: { id: customerId }, data: { orderCount: { increment: 1 }, lastOrderAt: new Date() } });
        if (fromCart) await tx.cartItem.deleteMany({ where: { customerId } });
        await this.notifications.notifyAdmins(
          {
            type: 'NEW_ORDER',
            titleEn: `New order ${created.orderNumber}`,
            titleAr: `طلب جديد ${created.orderNumber}`,
            bodyEn: `${lines.length} item(s), total ${money(created.totalAmount)} ${created.currency}.`,
            bodyAr: `${lines.length} منتج، الإجمالي ${money(created.totalAmount)} ${created.currency}.`,
            data: { orderId: created.id, orderNumber: created.orderNumber },
          },
          tx,
        );
        if (opts?.auditEntityType) {
          await tx.auditLog.create({
            data: {
              action: 'CREATE',
              entityType: opts.auditEntityType,
              entityId: created.id,
              newValues: {
                orderNumber: created.orderNumber,
                customerId,
                approvalStatus: 'PENDING_APPROVAL',
                totalAmount: String(created.totalAmount),
                currency: created.currency,
                ...(opts.auditMetadata ?? {}),
              } as Prisma.InputJsonValue,
            },
          });
        }
        return created;
      });
    } catch (err) {
      if (idempotencyKey && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.prisma.order.findFirst({ where: { idempotencyKey, customerId }, select: { id: true } });
        if (existing) return this.customerOrder(customerId, existing.id);
      }
      throw err;
    }
    await this.notifyStatus(order, 'PENDING');
    return this.customerOrder(customerId, order.id);
  }

  async changePickupPoint(customerId: string, id: string, dto: ChangeOrderPickupPointDto, lang: Lang) {
    const store = await this.settings.getStore();
    await this.inventory.transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} FOR UPDATE`;
      const order = await tx.order.findFirst({ where: { id, customerId } });
      if (!order) throw new NotFoundException('Order not found');
      if (order.status !== 'PENDING') {
        throw new BadRequestException('Pickup point can only be changed before order confirmation');
      }
      if (order.deliveryMethod !== 'PICKUP_POINT') {
        throw new BadRequestException('Pickup point can only be changed for PICKUP_POINT orders');
      }
      if (D(order.paidAmount).greaterThan(0)) {
        throw new BadRequestException('Cannot change pickup point after payment has been recorded');
      }

      const resolved = await this.delivery.resolveDeliverySelection(
        customerId,
        { deliveryMethod: 'PICKUP_POINT', pickupPointId: dto.pickupPointId },
        tx,
        lang,
      );
      const shippingFee = round2(resolved.deliveryFee);
      const afterDiscount = round2(D(order.subtotal).minus(order.discountAmount));
      const taxAmount = round2(afterDiscount.plus(shippingFee).times(store.taxRatePercent).div(100));
      const totalAmount = round2(afterDiscount.plus(shippingFee).plus(taxAmount).plus(order.paymentFeeSnapshot ?? D(0)));

      await tx.order.update({
        where: { id: order.id },
        data: {
          pickupPointId: resolved.pickupPointId,
          shippingFee,
          deliveryFeeSnapshot: shippingFee,
          taxAmount,
          totalAmount,
          shippingAddress: resolved.shippingAddressSnapshot,
          deliveryMethodSnapshot: resolved.deliveryMethodSnapshot,
        },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          fromStatus: order.status,
          toStatus: order.status,
          actorType: 'CUSTOMER',
          note: `Pickup point changed to ${resolved.pickupPointId}`,
        },
      });
    });
    return this.customerOrder(customerId, id);
  }

  private async nextOrderNumber(tx: Tx): Promise<string> {
    const d = new Date();
    const stamp = `${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
    for (let i = 0; i < 5; i++) {
      const candidate = `TWD-${stamp}-${String(randomInt(0, 100_000)).padStart(5, '0')}`;
      if (!(await tx.order.findUnique({ where: { orderNumber: candidate }, select: { id: true } }))) return candidate;
    }
    throw new BadRequestException('Could not allocate an order number, please retry');
  }

  async customerOrders(customerId: string, page = 1, limit = 20, status?: OrderStatus) {
    const where: Prisma.OrderWhereInput = { customerId, ...(status ? { status } : {}) };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({
        where,
        orderBy: { placedAt: 'desc' },
        select: {
          id: true,
          orderNumber: true,
          status: true,
          paymentStatus: true,
          paymentMethod: true,
          paymentMethodId: true,
          paymentFeeSnapshot: true,
          paymentMethodSnapshot: true,
          deliveryMethod: true,
          pickupPointId: true,
          shippingFee: true,
          deliveryFeeSnapshot: true,
          totalAmount: true,
          currency: true,
          placedAt: true,
          items: { take: 3, select: { productNameEn: true, productNameAr: true, imageUrl: true, quantity: true } },
          _count: { select: { items: true } },
        },
        ...pageArgs(page, limit),
      }),
      this.prisma.order.count({ where }),
    ]);
    return paginated(
      rows.map(({ _count, ...o }) => ({ ...o, itemCount: _count.items, canCancel: o.status === 'PENDING' || o.status === 'CONFIRMED' })),
      total,
      page,
      limit,
    );
  }

  /** Customer view of an order — excludes cost prices and internal notes. */
  async customerOrder(customerId: string, id: string) {
    const o = await this.prisma.order.findFirst({
      where: { id, customerId },
      include: {
        pickupPoint: { select: PICKUP_POINT_ORDER_SELECT },
        items: { select: { id: true, productId: true, variantId: true, productNameEn: true, productNameAr: true, variantTitle: true, sku: true, imageUrl: true, unitPrice: true, quantity: true, totalPrice: true } },
        statusHistory: { orderBy: { createdAt: 'asc' }, select: { toStatus: true, createdAt: true } },
      },
    });
    if (!o) throw new NotFoundException('Order not found');
    // Internal fields stay out of the customer view (the exchange rate is admin audit data).
    const { adminNotes: _adminNotes, stockState: _stockState, exchangeRate: _exchangeRate, ...rest } = o;
    return { ...rest, deliveryDetails: o.shippingAddress, canCancel: o.status === 'PENDING' || o.status === 'CONFIRMED' };
  }

  async customerCancel(customerId: string, id: string, reason?: string) {
    const o = await this.prisma.order.findFirst({ where: { id, customerId }, select: { status: true } });
    if (!o) throw new NotFoundException('Order not found');
    if (o.status !== 'PENDING' && o.status !== 'CONFIRMED') {
      throw new BadRequestException('This order can no longer be cancelled. Please contact support.');
    }
    await this.changeStatus(id, 'CANCELLED', { type: 'CUSTOMER' }, { note: reason?.trim() || 'Cancelled by customer' });
    return this.customerOrder(customerId, id);
  }
}

/** Derives the payment status from totals, payments and refunds. */
export function paymentStatusOf(total: Prisma.Decimal, paid: Prisma.Decimal, refunded: Prisma.Decimal): PaymentStatus {
  if (D(refunded).greaterThan(0)) return D(refunded).greaterThanOrEqualTo(paid) ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
  if (D(paid).greaterThanOrEqualTo(total) && D(total).greaterThan(0)) return 'PAID';
  if (D(paid).greaterThan(0)) return 'PENDING';
  return 'UNPAID';
}

function dayStart(s: string): Date {
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) throw new BadRequestException('Invalid "from" date');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) d.setUTCHours(0, 0, 0, 0);
  return d;
}

function dayEnd(s: string): Date {
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) throw new BadRequestException('Invalid "to" date');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) d.setUTCHours(23, 59, 59, 999);
  return d;
}
