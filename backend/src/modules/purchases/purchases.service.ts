import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, PurchaseOrderStatus } from '@prisma/client';
import { referenceNumber } from '../../common/utils/crypto';
import { D, money, round2, sum } from '../../common/utils/money';
import { orderByFrom, pageArgs, paginated } from '../../common/utils/pagination';
import { PrismaService } from '../../database/prisma.service';
import { InventoryService } from '../inventory/inventory.service';
import type { CreatePurchaseOrderDto, PurchaseItemDto, PurchaseQueryDto, ReceivePurchaseOrderDto, UpdatePurchaseOrderDto } from './dto/purchase.dto';

const DETAIL_INCLUDE = {
  supplier: { select: { id: true, name: true, companyName: true, email: true, phone: true } },
  createdBy: { select: { id: true, fullName: true } },
  items: {
    include: {
      product: { select: { id: true, sku: true, nameEn: true, nameAr: true, images: { where: { isPrimary: true }, take: 1, select: { url: true } } } },
      variant: { select: { id: true, sku: true, titleEn: true, titleAr: true } },
    },
  },
  payments: { orderBy: { paidAt: 'desc' as const } },
} satisfies Prisma.PurchaseOrderInclude;

/**
 * Purchase order lifecycle: DRAFT → (approve) ORDERED → (receive) PARTIALLY_RECEIVED → RECEIVED.
 * DRAFT/ORDERED without receipts can be CANCELLED; a partially received PO can be closed short.
 * Receiving adds stock (PURCHASE_RECEIPT), updates weighted-average cost and
 * creates the payable (receivedAmount). Supplier invoices are not expenses.
 */
@Injectable()
export class PurchasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
  ) {}

  async list(q: PurchaseQueryDto) {
    const where: Prisma.PurchaseOrderWhereInput = {
      ...(q.supplierId ? { supplierId: q.supplierId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
      ...(q.search ? { OR: [{ poNumber: { contains: q.search, mode: 'insensitive' } }, { supplier: { name: { contains: q.search, mode: 'insensitive' } } }] } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.purchaseOrder.findMany({
        where,
        include: { supplier: { select: { id: true, name: true } }, _count: { select: { items: true } }, payments: { select: { amount: true } } },
        orderBy: orderByFrom(q.sortBy, q.sortOrder, ['createdAt', 'totalAmount', 'poNumber', 'expectedDelivery'], { createdAt: 'desc' }),
        ...pageArgs(q.page, q.limit),
      }),
      this.prisma.purchaseOrder.count({ where }),
    ]);
    return paginated(
      rows.map(({ payments, ...po }) => {
        const paid = sum(payments.map((p) => p.amount));
        return { ...po, paidAmount: money(paid), outstandingAmount: money(D(po.receivedAmount).minus(paid)) };
      }),
      total,
      q.page,
      q.limit,
    );
  }

  async get(id: string) {
    const po = await this.prisma.purchaseOrder.findUnique({ where: { id }, include: DETAIL_INCLUDE });
    if (!po) throw new NotFoundException('Purchase order not found');
    const paid = sum(po.payments.map((p) => p.amount));
    return {
      ...po,
      paidAmount: money(paid),
      outstandingAmount: money(D(po.receivedAmount).minus(paid)),
      items: po.items.map((i) => ({ ...i, quantityRemaining: i.quantityOrdered - i.quantityReceived })),
    };
  }

  async create(dto: CreatePurchaseOrderDto, userId: string) {
    await this.assertSupplier(dto.supplierId);
    await this.assertItems(dto.items);
    const totals = this.totals(dto.items, dto.shippingCost, dto.taxAmount);
    let poNumber = referenceNumber('PO');
    for (let i = 0; i < 5 && (await this.prisma.purchaseOrder.findUnique({ where: { poNumber } })); i++) poNumber = referenceNumber('PO');
    const po = await this.prisma.purchaseOrder.create({
      data: {
        poNumber,
        supplierId: dto.supplierId,
        notes: dto.notes,
        expectedDelivery: dto.expectedDelivery ? new Date(dto.expectedDelivery) : null,
        shippingCost: dto.shippingCost ?? '0',
        taxAmount: dto.taxAmount ?? '0',
        subtotal: totals.subtotal,
        totalAmount: totals.total,
        createdById: userId,
        items: { create: dto.items.map((i) => ({ ...i, totalCost: round2(D(i.unitCost).times(i.quantityOrdered)) })) },
      },
    });
    return this.get(po.id);
  }

  async update(id: string, dto: UpdatePurchaseOrderDto) {
    const po = await this.get(id);
    if (po.status !== 'DRAFT') throw new BadRequestException('Only draft purchase orders can be edited');
    if (dto.supplierId) await this.assertSupplier(dto.supplierId);
    if (dto.items) await this.assertItems(dto.items);
    const items = dto.items ?? po.items.map((i) => ({ productId: i.productId, variantId: i.variantId ?? undefined, quantityOrdered: i.quantityOrdered, unitCost: i.unitCost.toString() }));
    const totals = this.totals(items, dto.shippingCost ?? po.shippingCost.toString(), dto.taxAmount ?? po.taxAmount.toString());
    await this.prisma.$transaction(async (tx) => {
      if (dto.items) {
        await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: id } });
        await tx.purchaseOrderItem.createMany({
          data: dto.items.map((i) => ({ ...i, purchaseOrderId: id, totalCost: round2(D(i.unitCost).times(i.quantityOrdered)) })),
        });
      }
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          supplierId: dto.supplierId,
          notes: dto.notes,
          expectedDelivery: dto.expectedDelivery ? new Date(dto.expectedDelivery) : undefined,
          shippingCost: dto.shippingCost,
          taxAmount: dto.taxAmount,
          subtotal: totals.subtotal,
          totalAmount: totals.total,
        },
      });
    });
    return this.get(id);
  }

  async approve(id: string) {
    const res = await this.prisma.purchaseOrder.updateMany({ where: { id, status: 'DRAFT' }, data: { status: 'ORDERED', orderedAt: new Date() } });
    if (!res.count) throw new BadRequestException('Only draft purchase orders can be approved');
    return this.get(id);
  }

  async receive(id: string, dto: ReceivePurchaseOrderDto, userId: string) {
    await this.inventory.transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${id} FOR UPDATE`;
      const po = await tx.purchaseOrder.findUnique({ where: { id }, include: { items: true } });
      if (!po) throw new NotFoundException('Purchase order not found');
      if (po.status !== 'ORDERED' && po.status !== 'PARTIALLY_RECEIVED') {
        throw new BadRequestException(`Cannot receive goods on a ${po.status.toLowerCase()} purchase order`);
      }
      const itemMap = new Map(po.items.map((i) => [i.id, i]));
      for (const line of dto.items) {
        const item = itemMap.get(line.itemId);
        if (!item) throw new BadRequestException(`Item ${line.itemId} is not on this purchase order`);
        const remaining = item.quantityOrdered - item.quantityReceived;
        if (line.quantity > remaining) {
          throw new BadRequestException(`Cannot receive ${line.quantity} for item ${line.itemId}; only ${remaining} remaining`);
        }
        await this.inventory.receive(
          tx,
          { productId: item.productId, variantId: item.variantId, quantity: line.quantity, unitCost: item.unitCost },
          { purchaseOrderId: po.id, poNumber: po.poNumber, userId },
        );
        await tx.purchaseOrderItem.update({ where: { id: item.id }, data: { quantityReceived: { increment: line.quantity } } });
        item.quantityReceived += line.quantity;
      }
      const fullyReceived = po.items.every((i) => i.quantityReceived >= i.quantityOrdered);
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: fullyReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED',
          receivedAt: fullyReceived ? new Date() : null,
          receivedAmount: this.receivedValue(po, po.items, fullyReceived),
          notes: dto.notes ? [po.notes, `Receipt: ${dto.notes}`].filter(Boolean).join('\n') : undefined,
        },
      });
    });
    return this.get(id);
  }

  async cancel(id: string, reason?: string) {
    const po = await this.get(id);
    if (po.status === 'PARTIALLY_RECEIVED') return this.closeShort(id, reason);
    if (po.status !== 'DRAFT' && po.status !== 'ORDERED') throw new BadRequestException(`A ${po.status.toLowerCase()} purchase order cannot be cancelled`);
    await this.prisma.purchaseOrder.update({
      where: { id },
      data: { status: 'CANCELLED', cancelledAt: new Date(), notes: reason ? [po.notes, `Cancelled: ${reason}`].filter(Boolean).join('\n') : undefined },
    });
    return this.get(id);
  }

  /** Accept a partial delivery as final: remaining quantities are dropped, payable stays at received value. */
  private async closeShort(id: string, reason?: string) {
    const po = await this.get(id);
    await this.prisma.purchaseOrder.update({
      where: { id },
      data: { status: 'RECEIVED', receivedAt: new Date(), notes: [po.notes, `Closed short${reason ? `: ${reason}` : ''}`].filter(Boolean).join('\n') },
    });
    return this.get(id);
  }

  // ---------------------------------------------------------------- helpers
  private totals(items: Pick<PurchaseItemDto, 'unitCost' | 'quantityOrdered'>[], shipping?: string, tax?: string) {
    const subtotal = round2(sum(items.map((i) => D(i.unitCost).times(i.quantityOrdered))));
    return { subtotal, total: round2(subtotal.plus(D(shipping)).plus(D(tax))) };
  }

  /** Received goods value plus a proportional share of shipping and tax. */
  private receivedValue(
    po: { subtotal: Prisma.Decimal; shippingCost: Prisma.Decimal; taxAmount: Prisma.Decimal; totalAmount: Prisma.Decimal },
    items: { quantityReceived: number; unitCost: Prisma.Decimal }[],
    fullyReceived: boolean,
  ) {
    if (fullyReceived) return po.totalAmount;
    const goods = sum(items.map((i) => D(i.unitCost).times(i.quantityReceived)));
    if (D(po.subtotal).isZero()) return round2(goods);
    const extras = D(po.shippingCost).plus(po.taxAmount).times(goods).div(po.subtotal);
    return round2(goods.plus(extras));
  }

  private async assertSupplier(id: string) {
    const s = await this.prisma.supplier.findFirst({ where: { id, deletedAt: null } });
    if (!s) throw new BadRequestException('Supplier not found');
    if (!s.isActive) throw new BadRequestException('Supplier is inactive');
  }

  private async assertItems(items: PurchaseItemDto[]) {
    const keys = items.map((i) => `${i.productId}:${i.variantId ?? ''}`);
    if (new Set(keys).size !== keys.length) throw new BadRequestException('Each product/variant may appear only once per purchase order');
    const products = await this.prisma.product.findMany({
      where: { id: { in: items.map((i) => i.productId) }, deletedAt: null },
      select: { id: true, sku: true, variants: { select: { id: true } } },
    });
    for (const item of items) {
      const p = products.find((x) => x.id === item.productId);
      if (!p) throw new BadRequestException(`Product ${item.productId} not found`);
      if (p.variants.length && !item.variantId) throw new BadRequestException(`${p.sku} has variants; choose a variant`);
      if (item.variantId && !p.variants.some((v) => v.id === item.variantId)) throw new BadRequestException(`Variant does not belong to ${p.sku}`);
    }
  }

  static readonly STATUSES = Object.values(PurchaseOrderStatus);
}
