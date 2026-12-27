import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { D, money } from '../../common/utils/money';
import { orderByFrom, pageArgs, paginated } from '../../common/utils/pagination';
import { buildExport, type ExportFormat } from '../../common/utils/tabular';
import { PrismaService } from '../../database/prisma.service';
import type { MovementQueryDto, StockAdjustmentDto, StockQueryDto } from './dto/inventory.dto';
import { InventoryService } from './inventory.service';

const STOCK_SELECT = {
  id: true,
  sku: true,
  nameEn: true,
  nameAr: true,
  stockQuantity: true,
  reservedQuantity: true,
  minStockAlert: true,
  currency: true,
  purchasePrice: true,
  sellingPrice: true,
  purchasePriceYER: true,
  sellingPriceYER: true,
  status: true,
  updatedAt: true,
  category: { select: { id: true, nameEn: true, nameAr: true } },
  brand: { select: { id: true, name: true } },
  images: { where: { isPrimary: true }, take: 1, select: { url: true } },
  variants: {
    orderBy: { createdAt: 'asc' },
    select: { id: true, sku: true, titleEn: true, titleAr: true, stockQuantity: true, reservedQuantity: true, isActive: true },
  },
} satisfies Prisma.ProductSelect;

type StockRow = Prisma.ProductGetPayload<{ select: typeof STOCK_SELECT }>;

export function stockStatus(stock: number, reserved: number, min: number): 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK' {
  const available = stock - reserved;
  if (available <= 0) return 'OUT_OF_STOCK';
  if (stock <= min) return 'LOW_STOCK';
  return 'IN_STOCK';
}

@Injectable()
export class InventoryAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
  ) {}

  private stockWhere(q: StockQueryDto): Prisma.ProductWhereInput {
    const fields = this.prisma.product.fields;
    return {
      deletedAt: null,
      ...(q.categoryId ? { OR: [{ categoryId: q.categoryId }, { subcategoryId: q.categoryId }] } : {}),
      ...(q.brandId ? { brandId: q.brandId } : {}),
      ...(q.stock === 'out' ? { stockQuantity: { lte: 0 } } : {}),
      ...(q.stock === 'low' ? { stockQuantity: { gt: 0, lte: fields.minStockAlert } } : {}),
      ...(q.stock === 'in' ? { stockQuantity: { gt: fields.minStockAlert } } : {}),
      ...(q.search
        ? {
            AND: [
              {
                OR: [
                  { nameEn: { contains: q.search, mode: 'insensitive' } },
                  { nameAr: { contains: q.search } },
                  { sku: { contains: q.search, mode: 'insensitive' } },
                  { barcode: { contains: q.search } },
                ],
              },
            ],
          }
        : {}),
    };
  }

  private shape(p: StockRow) {
    const { images, ...rest } = p;
    return {
      ...rest,
      image: images[0]?.url ?? null,
      availableQuantity: p.stockQuantity - p.reservedQuantity,
      // YER (base currency); null while a SAR product has no exchange rate yet.
      stockValue: p.purchasePriceYER === null ? null : money(D(p.purchasePriceYER).times(p.stockQuantity)),
      stockStatus: stockStatus(p.stockQuantity, p.reservedQuantity, p.minStockAlert),
    };
  }

  async stock(q: StockQueryDto) {
    const where = this.stockWhere(q);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        select: STOCK_SELECT,
        orderBy: orderByFrom(q.sortBy, q.sortOrder, ['stockQuantity', 'nameEn', 'sku', 'updatedAt'], { stockQuantity: 'asc' }),
        ...pageArgs(q.page, q.limit),
      }),
      this.prisma.product.count({ where }),
    ]);
    return paginated(rows.map((r) => this.shape(r)), total, q.page, q.limit);
  }

  async movements(q: MovementQueryDto) {
    const where: Prisma.StockMovementWhereInput = {
      ...(q.productId ? { productId: q.productId } : {}),
      ...(q.variantId ? { variantId: q.variantId } : {}),
      ...(q.type ? { operationType: q.type } : {}),
      ...(q.userId ? { userId: q.userId } : {}),
      ...(q.from || q.to
        ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } }
        : {}),
      ...(q.search
        ? {
            OR: [
              { product: { sku: { contains: q.search, mode: 'insensitive' } } },
              { product: { nameEn: { contains: q.search, mode: 'insensitive' } } },
              { reason: { contains: q.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.stockMovement.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include: {
          product: { select: { id: true, sku: true, nameEn: true, nameAr: true } },
          variant: { select: { id: true, sku: true, titleEn: true, titleAr: true } },
          user: { select: { id: true, fullName: true } },
        },
        ...pageArgs(q.page, q.limit),
      }),
      this.prisma.stockMovement.count({ where }),
    ]);
    return paginated(items, total, q.page, q.limit);
  }

  async adjust(dto: StockAdjustmentDto, userId: string) {
    return this.inventory.transaction(async (tx) => {
      await this.inventory.lock(tx, [dto]);
      const holder = dto.variantId
        ? await tx.productVariant.findUniqueOrThrow({ where: { id: dto.variantId }, select: { stockQuantity: true } })
        : await tx.product.findUniqueOrThrow({ where: { id: dto.productId }, select: { stockQuantity: true } });

      let delta: number;
      switch (dto.type) {
        case 'ADDITION':
          delta = dto.quantity;
          break;
        case 'ADJUSTMENT':
          delta = dto.quantity - holder.stockQuantity;
          break;
        default:
          delta = -dto.quantity;
      }
      if (delta === 0) throw new BadRequestException(dto.type === 'ADJUSTMENT' ? 'Counted quantity equals current stock' : 'Quantity must be greater than zero');
      const movement = await this.inventory.move(tx, {
        productId: dto.productId,
        variantId: dto.variantId,
        delta,
        type: dto.type,
        reason: dto.reason,
        referenceType: 'MANUAL',
        userId,
      });
      return tx.stockMovement.findUniqueOrThrow({
        where: { id: movement.id },
        include: { product: { select: { id: true, sku: true, nameEn: true, stockQuantity: true } }, variant: { select: { id: true, sku: true, stockQuantity: true } } },
      });
    });
  }

  async alerts() {
    const fields = this.prisma.product.fields;
    const [low, out] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where: { deletedAt: null, status: { not: 'ARCHIVED' }, stockQuantity: { gt: 0, lte: fields.minStockAlert } },
        select: STOCK_SELECT,
        orderBy: { stockQuantity: 'asc' },
        take: 100,
      }),
      this.prisma.product.findMany({
        where: { deletedAt: null, status: { not: 'ARCHIVED' }, stockQuantity: { lte: 0 } },
        select: STOCK_SELECT,
        orderBy: { updatedAt: 'desc' },
        take: 100,
      }),
    ]);
    return { lowStock: low.map((r) => this.shape(r)), outOfStock: out.map((r) => this.shape(r)) };
  }

  async summary() {
    const [agg] = await this.prisma.$queryRaw<
      { products: bigint; units: bigint | null; reserved: bigint | null; value: Prisma.Decimal | null; retail: Prisma.Decimal | null; low: bigint; out: bigint }[]
    >`
      SELECT COUNT(*)                                                         AS products,
             SUM("stockQuantity")                                             AS units,
             SUM("reservedQuantity")                                          AS reserved,
             SUM(GREATEST("stockQuantity",0) * "purchasePriceYER")            AS value,
             SUM(GREATEST("stockQuantity",0) * COALESCE("discountPriceYER","sellingPriceYER")) AS retail,
             COUNT(*) FILTER (WHERE "stockQuantity" > 0 AND "stockQuantity" <= "minStockAlert") AS low,
             COUNT(*) FILTER (WHERE "stockQuantity" <= 0)                     AS out
      FROM products WHERE "deletedAt" IS NULL AND status <> 'ARCHIVED'`;
    const byCategory = await this.prisma.$queryRaw<{ id: string; nameEn: string; nameAr: string; units: bigint; value: Prisma.Decimal }[]>`
      SELECT c.id, c."nameEn", c."nameAr", COALESCE(SUM(p."stockQuantity"),0) AS units,
             COALESCE(SUM(GREATEST(p."stockQuantity",0) * p."purchasePriceYER"),0) AS value
      FROM categories c JOIN products p ON p."categoryId" = c.id AND p."deletedAt" IS NULL AND p.status <> 'ARCHIVED'
      GROUP BY c.id ORDER BY value DESC`;
    const since = new Date(Date.now() - 30 * 86_400_000);
    const movements = await this.prisma.stockMovement.groupBy({
      by: ['operationType'],
      where: { createdAt: { gte: since } },
      _sum: { quantity: true },
      _count: true,
    });
    return {
      totalProducts: Number(agg.products),
      totalUnits: Number(agg.units ?? 0),
      reservedUnits: Number(agg.reserved ?? 0),
      stockValueAtCost: money(agg.value),
      stockValueAtRetail: money(agg.retail),
      lowStockCount: Number(agg.low),
      outOfStockCount: Number(agg.out),
      byCategory: byCategory.map((c) => ({ ...c, units: Number(c.units), value: money(c.value) })),
      last30Days: movements.map((m) => ({ type: m.operationType, count: m._count, quantity: m._sum.quantity ?? 0 })),
    };
  }

  async export(q: StockQueryDto, format: ExportFormat) {
    const rows = await this.prisma.product.findMany({ where: this.stockWhere(q), select: STOCK_SELECT, orderBy: { sku: 'asc' }, take: 20_000 });
    const data = rows.map((r) => this.shape(r));
    return buildExport(
      data,
      [
        { header: 'SKU', value: (r) => r.sku },
        { header: 'Name (EN)', value: (r) => r.nameEn, width: 36 },
        { header: 'Name (AR)', value: (r) => r.nameAr, width: 36 },
        { header: 'Category', value: (r) => r.category.nameEn },
        { header: 'Brand', value: (r) => r.brand?.name },
        { header: 'On hand', value: (r) => r.stockQuantity },
        { header: 'Reserved', value: (r) => r.reservedQuantity },
        { header: 'Available', value: (r) => r.availableQuantity },
        { header: 'Min alert', value: (r) => r.minStockAlert },
        { header: 'Status', value: (r) => r.stockStatus },
        { header: 'Currency', value: (r) => r.currency },
        { header: 'Unit cost', value: (r) => money(r.purchasePrice) },
        { header: 'Unit cost (YER)', value: (r) => (r.purchasePriceYER === null ? '' : money(r.purchasePriceYER)) },
        { header: 'Stock value (YER)', value: (r) => r.stockValue },
      ],
      format,
      'shely-inventory',
    );
  }
}
