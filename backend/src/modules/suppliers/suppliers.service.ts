import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { D, money } from '../../common/utils/money';
import { orderByFrom, pageArgs, paginated } from '../../common/utils/pagination';
import { buildExport, type ExportFormat } from '../../common/utils/tabular';
import { PrismaService } from '../../database/prisma.service';
import type { CreateSupplierDto, SupplierPaymentDto, SupplierQueryDto, UpdateSupplierDto } from './dto/supplier.dto';

interface BalanceRow {
  supplierId: string;
  received: Prisma.Decimal;
  ordered: Prisma.Decimal;
  paid: Prisma.Decimal;
  poCount: bigint;
}

/**
 * Accounts payable per supplier:
 *   payable     = value of goods RECEIVED (not merely ordered)
 *   outstanding = payable − payments
 */
@Injectable()
export class SuppliersService {
  constructor(private readonly prisma: PrismaService) {}

  async balances(ids?: string[]): Promise<Map<string, { totalPurchased: string; totalOrdered: string; totalPaid: string; outstandingBalance: string; purchaseOrderCount: number }>> {
    const filter = ids?.length ? Prisma.sql`WHERE s.id IN (${Prisma.join(ids)})` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<BalanceRow[]>`
      SELECT s.id AS "supplierId",
             COALESCE((SELECT SUM(po."receivedAmount") FROM purchase_orders po WHERE po."supplierId" = s.id), 0) AS received,
             COALESCE((SELECT SUM(po."totalAmount") FROM purchase_orders po WHERE po."supplierId" = s.id AND po.status NOT IN ('CANCELLED','DRAFT')), 0) AS ordered,
             COALESCE((SELECT SUM(sp.amount) FROM supplier_payments sp WHERE sp."supplierId" = s.id), 0) AS paid,
             (SELECT COUNT(*) FROM purchase_orders po WHERE po."supplierId" = s.id) AS "poCount"
      FROM suppliers s ${filter}`;
    return new Map(
      rows.map((r) => [
        r.supplierId,
        {
          totalPurchased: money(r.received),
          totalOrdered: money(r.ordered),
          totalPaid: money(r.paid),
          outstandingBalance: money(D(r.received).minus(r.paid)),
          purchaseOrderCount: Number(r.poCount),
        },
      ]),
    );
  }

  private where(q: SupplierQueryDto): Prisma.SupplierWhereInput {
    return {
      deletedAt: null,
      ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
      ...(q.search
        ? {
            OR: [
              { name: { contains: q.search, mode: 'insensitive' } },
              { companyName: { contains: q.search, mode: 'insensitive' } },
              { contactPerson: { contains: q.search, mode: 'insensitive' } },
              { email: { contains: q.search, mode: 'insensitive' } },
              { phone: { contains: q.search } },
            ],
          }
        : {}),
    };
  }

  async list(q: SupplierQueryDto) {
    const where = this.where(q);
    if (q.hasBalance) {
      const all = await this.prisma.supplier.findMany({ where, select: { id: true } });
      const b = await this.balances(all.map((s) => s.id));
      const withBalance = all.filter((s) => D(b.get(s.id)?.outstandingBalance ?? 0).greaterThan(0)).map((s) => s.id);
      where.id = { in: withBalance };
    }
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.supplier.findMany({
        where,
        orderBy: orderByFrom(q.sortBy, q.sortOrder, ['name', 'createdAt'], { name: 'asc' }),
        ...pageArgs(q.page, q.limit),
      }),
      this.prisma.supplier.count({ where }),
    ]);
    const balances = await this.balances(rows.map((r) => r.id));
    return paginated(rows.map((r) => ({ ...r, ...balances.get(r.id) })), total, q.page, q.limit);
  }

  async get(id: string) {
    const s = await this.prisma.supplier.findFirst({ where: { id, deletedAt: null } });
    if (!s) throw new NotFoundException('Supplier not found');
    const [balances, purchaseOrders, payments, products] = await Promise.all([
      this.balances([id]),
      this.prisma.purchaseOrder.findMany({
        where: { supplierId: id },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: { _count: { select: { items: true } }, payments: { select: { amount: true } } },
      }),
      this.prisma.supplierPayment.findMany({ where: { supplierId: id }, orderBy: { paidAt: 'desc' }, take: 50, include: { purchaseOrder: { select: { id: true, poNumber: true } }, recordedBy: { select: { id: true, fullName: true } } } }),
      this.prisma.$queryRaw<{ id: string; sku: string; nameEn: string; nameAr: string; quantity: bigint; lastUnitCost: Prisma.Decimal; lastPurchasedAt: Date }[]>`
        SELECT p.id, p.sku, p."nameEn", p."nameAr",
               SUM(i."quantityReceived") AS quantity,
               (ARRAY_AGG(i."unitCost" ORDER BY po."createdAt" DESC))[1] AS "lastUnitCost",
               MAX(po."createdAt") AS "lastPurchasedAt"
        FROM purchase_order_items i
        JOIN purchase_orders po ON po.id = i."purchaseOrderId" AND po."supplierId" = ${id} AND po.status <> 'CANCELLED'
        JOIN products p ON p.id = i."productId"
        GROUP BY p.id ORDER BY "lastPurchasedAt" DESC`,
    ]);
    return {
      ...s,
      ...balances.get(id),
      purchaseOrders: purchaseOrders.map(({ payments: pays, ...po }) => ({
        ...po,
        paidAmount: money(pays.reduce((acc, p) => acc.plus(p.amount), D(0))),
      })),
      payments,
      productsSupplied: products.map((p) => ({ ...p, quantity: Number(p.quantity), lastUnitCost: money(p.lastUnitCost) })),
    };
  }

  create(dto: CreateSupplierDto) {
    return this.prisma.supplier.create({ data: dto });
  }

  async update(id: string, dto: UpdateSupplierDto) {
    await this.assertExists(id);
    return this.prisma.supplier.update({ where: { id }, data: dto });
  }

  async remove(id: string) {
    await this.assertExists(id);
    const open = await this.prisma.purchaseOrder.count({ where: { supplierId: id, status: { in: ['ORDERED', 'PARTIALLY_RECEIVED'] } } });
    if (open) throw new BadRequestException(`Supplier has ${open} open purchase order(s)`);
    const bal = (await this.balances([id])).get(id);
    if (bal && !D(bal.outstandingBalance).isZero()) throw new BadRequestException(`Supplier has an outstanding balance of ${bal.outstandingBalance}`);
    await this.prisma.supplier.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } });
    return { id, deleted: true };
  }

  async payments(id: string) {
    await this.assertExists(id);
    return this.prisma.supplierPayment.findMany({
      where: { supplierId: id },
      orderBy: { paidAt: 'desc' },
      include: { purchaseOrder: { select: { id: true, poNumber: true } }, recordedBy: { select: { id: true, fullName: true } } },
    });
  }

  /** Records a payment that settles payables. Overpayment beyond received goods is rejected. */
  async addPayment(id: string, dto: SupplierPaymentDto, userId: string) {
    await this.assertExists(id);
    if (D(dto.amount).lessThanOrEqualTo(0)) throw new BadRequestException('amount must be greater than 0');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM suppliers WHERE id = ${id} FOR UPDATE`;
      if (dto.purchaseOrderId) {
        const po = await tx.purchaseOrder.findFirst({ where: { id: dto.purchaseOrderId, supplierId: id }, include: { payments: true } });
        if (!po) throw new BadRequestException('Purchase order does not belong to this supplier');
        if (po.status === 'CANCELLED' || po.status === 'DRAFT') throw new BadRequestException(`Cannot pay a ${po.status.toLowerCase()} purchase order`);
        const poPaid = po.payments.reduce((acc, p) => acc.plus(p.amount), D(0));
        if (poPaid.plus(dto.amount).greaterThan(po.receivedAmount)) {
          throw new BadRequestException(`Payment exceeds the received value of ${po.poNumber} (received ${money(po.receivedAmount)}, already paid ${money(poPaid)})`);
        }
      }
      const [row] = await tx.$queryRaw<{ received: Prisma.Decimal; paid: Prisma.Decimal }[]>`
        SELECT COALESCE((SELECT SUM("receivedAmount") FROM purchase_orders WHERE "supplierId" = ${id}),0) AS received,
               COALESCE((SELECT SUM(amount) FROM supplier_payments WHERE "supplierId" = ${id}),0) AS paid`;
      const outstanding = D(row.received).minus(row.paid);
      if (D(dto.amount).greaterThan(outstanding)) {
        throw new BadRequestException(`Payment exceeds the outstanding balance of ${money(outstanding)}`);
      }
      return tx.supplierPayment.create({
        data: {
          supplierId: id,
          purchaseOrderId: dto.purchaseOrderId,
          amount: dto.amount,
          method: dto.method ?? 'BANK_TRANSFER',
          reference: dto.reference,
          notes: dto.notes,
          paidAt: dto.paidAt ? new Date(dto.paidAt) : new Date(),
          recordedById: userId,
        },
      });
    });
  }

  async report(q: SupplierQueryDto) {
    const suppliers = await this.prisma.supplier.findMany({ where: this.where(q), orderBy: { name: 'asc' } });
    const balances = await this.balances(suppliers.map((s) => s.id));
    const rows = suppliers.map((s) => ({ id: s.id, name: s.name, companyName: s.companyName, isActive: s.isActive, ...balances.get(s.id)! }));
    const totals = rows.reduce(
      (acc, r) => ({
        totalPurchased: acc.totalPurchased.plus(r.totalPurchased),
        totalPaid: acc.totalPaid.plus(r.totalPaid),
        outstandingBalance: acc.outstandingBalance.plus(r.outstandingBalance),
      }),
      { totalPurchased: D(0), totalPaid: D(0), outstandingBalance: D(0) },
    );
    return {
      suppliers: rows,
      totals: { totalPurchased: money(totals.totalPurchased), totalPaid: money(totals.totalPaid), outstandingBalance: money(totals.outstandingBalance) },
    };
  }

  async export(q: SupplierQueryDto, format: ExportFormat) {
    const { suppliers } = await this.report(q);
    return buildExport(
      suppliers,
      [
        { header: 'Supplier', value: (r) => r.name, width: 28 },
        { header: 'Company', value: (r) => r.companyName, width: 28 },
        { header: 'Purchase orders', value: (r) => r.purchaseOrderCount },
        { header: 'Ordered', value: (r) => r.totalOrdered },
        { header: 'Received (payable)', value: (r) => r.totalPurchased },
        { header: 'Paid', value: (r) => r.totalPaid },
        { header: 'Outstanding', value: (r) => r.outstandingBalance },
      ],
      format,
      'shely-suppliers',
    );
  }

  private async assertExists(id: string) {
    const s = await this.prisma.supplier.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
    if (!s) throw new NotFoundException('Supplier not found');
  }
}
