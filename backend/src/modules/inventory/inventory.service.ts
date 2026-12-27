import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Currency, Prisma, StockOperationType } from '@prisma/client';
import { D, round2 } from '../../common/utils/money';
import { PrismaService } from '../../database/prisma.service';
import { isForeign, MissingExchangeRateError, toYer } from '../currency/currency';
import { ExchangeRateService } from '../currency/exchange-rate.service';
import { NotificationsService } from '../notifications/notifications.service';

export type Tx = Prisma.TransactionClient;

export interface StockLine {
  productId: string;
  variantId?: string | null;
  quantity: number; // always positive
}

export interface MovementInput {
  productId: string;
  variantId?: string | null;
  /** signed change of on-hand stock */
  delta: number;
  /** signed change of reserved stock applied atomically with the movement */
  reservedDelta?: number;
  type: StockOperationType;
  reason?: string;
  referenceType?: 'ORDER' | 'PURCHASE_ORDER' | 'MANUAL' | 'IMPORT' | 'PRODUCT';
  referenceId?: string;
  userId?: string;
}

interface LockedProduct {
  id: string;
  sku: string;
  nameEn: string;
  nameAr: string;
  stockQuantity: number;
  reservedQuantity: number;
  minStockAlert: number;
  currency: Currency;
  purchasePrice: Prisma.Decimal; // in `currency`
  purchasePriceYER: Prisma.Decimal | null;
}

interface LockedVariant {
  id: string;
  productId: string;
  sku: string;
  stockQuantity: number;
  reservedQuantity: number;
}

/**
 * The single writer of stock quantities. All methods must run inside a
 * transaction supplied by the caller; rows are locked with SELECT … FOR UPDATE
 * in a deterministic order so concurrent orders cannot oversell.
 */
@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly rates: ExchangeRateService,
  ) {}

  /** Locks the product and variant rows touched by `lines` (sorted by id to avoid deadlocks). */
  async lock(tx: Tx, lines: { productId: string; variantId?: string | null }[]) {
    const productIds = [...new Set(lines.map((l) => l.productId))].sort();
    const variantIds = [...new Set(lines.map((l) => l.variantId).filter((v): v is string => !!v))].sort();
    const products = productIds.length
      ? await tx.$queryRaw<LockedProduct[]>`
          SELECT id, sku, "nameEn", "nameAr", "stockQuantity", "reservedQuantity", "minStockAlert", "currency", "purchasePrice", "purchasePriceYER"
          FROM products WHERE id IN (${Prisma.join(productIds)}) AND "deletedAt" IS NULL ORDER BY id FOR UPDATE`
      : [];
    const variants = variantIds.length
      ? await tx.$queryRaw<LockedVariant[]>`
          SELECT id, "productId", sku, "stockQuantity", "reservedQuantity"
          FROM product_variants WHERE id IN (${Prisma.join(variantIds)}) ORDER BY id FOR UPDATE`
      : [];
    const pMap = new Map(products.map((p) => [p.id, p]));
    const vMap = new Map(variants.map((v) => [v.id, v]));
    for (const l of lines) {
      if (!pMap.has(l.productId)) throw new NotFoundException(`Product ${l.productId} not found`);
      if (l.variantId) {
        const v = vMap.get(l.variantId);
        if (!v || v.productId !== l.productId) throw new BadRequestException(`Variant ${l.variantId} does not belong to product`);
      }
    }
    return { products: pMap, variants: vMap };
  }

  /** Ensures stock is addressed at the right level (variant when the product has variants). */
  private async assertLevel(tx: Tx, productId: string, variantId?: string | null) {
    if (variantId) return;
    const count = await tx.productVariant.count({ where: { productId } });
    if (count > 0) throw new BadRequestException('This product has variants; specify variantId');
  }

  /** Reserve stock for a pending order. Throws when available stock is insufficient. */
  async reserve(tx: Tx, lines: StockLine[]) {
    const { products, variants } = await this.lock(tx, lines);
    for (const l of this.merge(lines)) {
      await this.assertLevel(tx, l.productId, l.variantId);
      const holder = l.variantId ? variants.get(l.variantId)! : products.get(l.productId)!;
      const available = holder.stockQuantity - holder.reservedQuantity;
      if (available < l.quantity) {
        throw new BadRequestException(
          `Insufficient stock for ${holder.sku}: requested ${l.quantity}, available ${Math.max(0, available)}`,
        );
      }
      holder.reservedQuantity += l.quantity;
      await this.writeReserved(tx, l, l.quantity);
      if (l.variantId) products.get(l.productId)!.reservedQuantity += l.quantity;
    }
  }

  /** Release a reservation (pending order cancelled). */
  async release(tx: Tx, lines: StockLine[]) {
    await this.lock(tx, lines);
    for (const l of this.merge(lines)) await this.writeReserved(tx, l, -l.quantity);
  }

  /** Convert reservation into an actual deduction (order confirmed). */
  async commitReservation(tx: Tx, lines: StockLine[], ref: { orderId: string; orderNumber: string; userId?: string }) {
    await this.lock(tx, lines);
    for (const l of this.merge(lines)) {
      await this.move(tx, {
        productId: l.productId,
        variantId: l.variantId,
        delta: -l.quantity,
        reservedDelta: -l.quantity,
        type: 'SALE_DEDUCTION',
        reason: `Order ${ref.orderNumber} confirmed`,
        referenceType: 'ORDER',
        referenceId: ref.orderId,
        userId: ref.userId,
      });
    }
  }

  /** Put stock back (cancellation after deduction, or customer return). */
  async restock(
    tx: Tx,
    lines: StockLine[],
    type: 'CANCELLATION_RESTOCK' | 'RETURN_RESTOCK',
    ref: { orderId: string; orderNumber: string; userId?: string },
  ) {
    await this.lock(tx, lines);
    for (const l of this.merge(lines)) {
      await this.move(tx, {
        productId: l.productId,
        variantId: l.variantId,
        delta: l.quantity,
        type,
        reason: `Order ${ref.orderNumber} ${type === 'RETURN_RESTOCK' ? 'returned' : 'cancelled'}`,
        referenceType: 'ORDER',
        referenceId: ref.orderId,
        userId: ref.userId,
      });
    }
  }

  /**
   * Receive purchased goods: adds stock and updates the product's
   * weighted-average unit cost: (oldQty·oldCost + qty·unitCost) / (oldQty + qty).
   * Purchase-order costs are YER, so the average is taken in YER; the cost is then stored in the
   * product's own currency (÷ rate for SAR products) with its YER value re-derived from it.
   */
  async receive(
    tx: Tx,
    line: StockLine & { unitCost: Prisma.Decimal },
    ref: { purchaseOrderId: string; poNumber: string; userId?: string },
  ) {
    const { products } = await this.lock(tx, [line]);
    const p = products.get(line.productId)!;
    const rate = isForeign(p.currency) ? await this.rates.lockedRate(tx, p.currency) : null;
    if (isForeign(p.currency) && !rate) throw new MissingExchangeRateError(p.currency);
    const oldQty = Math.max(0, p.stockQuantity);
    const oldCostYer = p.purchasePriceYER ?? toYer(p.purchasePrice, p.currency, rate);
    const newCostYer = round2(
      oldQty + line.quantity === 0
        ? line.unitCost
        : D(oldCostYer).times(oldQty).plus(D(line.unitCost).times(line.quantity)).div(oldQty + line.quantity),
    );
    const newCost = rate ? round2(newCostYer.div(rate)) : newCostYer;
    await this.move(tx, {
      productId: line.productId,
      variantId: line.variantId,
      delta: line.quantity,
      type: 'PURCHASE_RECEIPT',
      reason: `Received on ${ref.poNumber}`,
      referenceType: 'PURCHASE_ORDER',
      referenceId: ref.purchaseOrderId,
      userId: ref.userId,
    });
    if (!newCost.equals(p.purchasePrice)) {
      const purchasePriceYER = toYer(newCost, p.currency, rate);
      await tx.product.update({ where: { id: p.id }, data: { purchasePrice: newCost, purchasePriceYER } });
      await tx.productPriceHistory.create({
        data: {
          productId: p.id,
          field: 'PURCHASE_PRICE',
          oldValue: p.purchasePrice,
          newValue: newCost,
          oldCurrency: p.currency,
          newCurrency: p.currency,
          reason: `Weighted-average cost after ${ref.poNumber}`,
          userId: ref.userId,
        },
      });
      p.purchasePrice = newCost;
      p.purchasePriceYER = purchasePriceYER;
    }
  }

  /**
   * Records a movement and updates on-hand (and optionally reserved) stock.
   * Caller must have locked the rows. On-hand stock may never drop below
   * the reserved quantity, nor below zero.
   */
  async move(tx: Tx, m: MovementInput) {
    await this.assertLevel(tx, m.productId, m.variantId);
    const reservedDelta = m.reservedDelta ?? 0;
    const product = await tx.product.findUniqueOrThrow({
      where: { id: m.productId },
      select: { id: true, sku: true, nameEn: true, nameAr: true, stockQuantity: true, reservedQuantity: true, minStockAlert: true },
    });
    const holder = m.variantId
      ? await tx.productVariant.findUniqueOrThrow({ where: { id: m.variantId }, select: { sku: true, stockQuantity: true, reservedQuantity: true } })
      : product;

    const previous = holder.stockQuantity;
    const next = previous + m.delta;
    const nextReserved = holder.reservedQuantity + reservedDelta;
    if (next < 0) throw new BadRequestException(`Stock for ${holder.sku} cannot go below zero (current ${previous})`);
    if (next < nextReserved) {
      throw new BadRequestException(
        `Cannot reduce ${holder.sku} to ${next}: ${nextReserved} unit(s) are reserved by pending orders`,
      );
    }

    if (m.variantId) {
      await tx.productVariant.update({
        where: { id: m.variantId },
        data: { stockQuantity: next, reservedQuantity: Math.max(0, nextReserved) },
      });
    }
    const productNext = product.stockQuantity + m.delta;
    await tx.product.update({
      where: { id: m.productId },
      data: { stockQuantity: productNext, reservedQuantity: Math.max(0, product.reservedQuantity + reservedDelta) },
    });

    const movement = await tx.stockMovement.create({
      data: {
        productId: m.productId,
        variantId: m.variantId ?? null,
        quantity: m.delta,
        previousStock: previous,
        newStock: next,
        operationType: m.type,
        reason: m.reason,
        referenceType: m.referenceType,
        referenceId: m.referenceId,
        userId: m.userId,
      },
    });

    await this.alertIfNeeded(tx, product, product.stockQuantity, productNext);
    return movement;
  }

  /** Emits LOW_STOCK / OUT_OF_STOCK staff notifications when a threshold is crossed downward. */
  private async alertIfNeeded(
    tx: Tx,
    p: { id: string; sku: string; nameEn: string; nameAr: string; minStockAlert: number },
    before: number,
    after: number,
  ) {
    if (after >= before) return;
    if (after <= 0 && before > 0) {
      await this.notifications.notifyAdmins(
        {
          type: 'OUT_OF_STOCK',
          titleEn: `Out of stock: ${p.nameEn}`,
          titleAr: `نفاد المخزون: ${p.nameAr}`,
          bodyEn: `${p.sku} has no units left.`,
          bodyAr: `المنتج ${p.sku} لم يتبق منه أي قطعة.`,
          data: { productId: p.id, sku: p.sku, stock: after },
        },
        tx,
      );
    } else if (after > 0 && after <= p.minStockAlert && before > p.minStockAlert) {
      await this.notifications.notifyAdmins(
        {
          type: 'LOW_STOCK',
          titleEn: `Low stock: ${p.nameEn}`,
          titleAr: `مخزون منخفض: ${p.nameAr}`,
          bodyEn: `${p.sku} is down to ${after} unit(s) (alert level ${p.minStockAlert}).`,
          bodyAr: `المنتج ${p.sku} وصل إلى ${after} قطعة (حد التنبيه ${p.minStockAlert}).`,
          data: { productId: p.id, sku: p.sku, stock: after, threshold: p.minStockAlert },
        },
        tx,
      );
    }
  }

  private async writeReserved(tx: Tx, l: StockLine, delta: number) {
    if (l.variantId) {
      await tx.$executeRaw`UPDATE product_variants SET "reservedQuantity" = GREATEST(0, "reservedQuantity" + ${delta}), "updatedAt" = now() WHERE id = ${l.variantId}`;
    }
    await tx.$executeRaw`UPDATE products SET "reservedQuantity" = GREATEST(0, "reservedQuantity" + ${delta}), "updatedAt" = now() WHERE id = ${l.productId}`;
  }

  /** Merge duplicate product/variant lines. */
  private merge(lines: StockLine[]): StockLine[] {
    const map = new Map<string, StockLine>();
    for (const l of lines) {
      if (!Number.isInteger(l.quantity) || l.quantity <= 0) throw new BadRequestException('Quantity must be a positive integer');
      const key = `${l.productId}:${l.variantId ?? ''}`;
      const prev = map.get(key);
      map.set(key, prev ? { ...prev, quantity: prev.quantity + l.quantity } : { ...l });
    }
    return [...map.values()];
  }

  /** Transaction helper with sane timeouts for stock operations. */
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn, { timeout: 15_000, maxWait: 5_000 });
  }
}
