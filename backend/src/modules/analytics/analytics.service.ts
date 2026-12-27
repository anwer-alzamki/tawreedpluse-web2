import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { resolveRange, startOfMonth } from '../../common/utils/date-range';
import { D, money } from '../../common/utils/money';
import { PrismaService } from '../../database/prisma.service';
import { InventoryAdminService } from '../inventory/inventory-admin.service';
import { ORDER_LIST_INCLUDE, shapeOrderRow } from '../orders/order-selects';

export type Granularity = 'day' | 'week' | 'month' | 'year';
export interface Range {
  from: Date;
  to: Date;
}

interface PnlRow {
  orders: bigint;
  grossSales: Prisma.Decimal | null;
  discounts: Prisma.Decimal | null;
  shipping: Prisma.Decimal | null;
  vat: Prisma.Decimal | null;
  cogs: Prisma.Decimal | null;
  units: bigint | null;
}

const STEP: Record<Granularity, string> = { day: '1 day', week: '1 week', month: '1 month', year: '1 year' };
const DEFAULT_SPAN_DAYS: Record<Granularity, number> = { day: 30, week: 84, month: 365, year: 365 * 5 };

/** Timestamps are stored as UTC wall time (timestamp without time zone); bind them explicitly. */
const ts = (d: Date) => Prisma.sql`${d.toISOString()}::timestamp`;
const pct = (part: Prisma.Decimal, whole: Prisma.Decimal) => (whole.isZero() ? '0.00' : part.div(whole).times(100).toFixed(2));
/** Orders that count as recognised sales: delivered within the range (returned orders are no longer DELIVERED). */
const recognised = (r: Range) => Prisma.sql`o.status = 'DELIVERED' AND o."deliveredAt" BETWEEN ${ts(r.from)} AND ${ts(r.to)}`;

/**
 * Dashboard analytics and financial reports. Accounting definitions follow
 * docs/ARCHITECTURE.md §4: revenue = net sales + shipping (VAT excluded),
 * COGS from the cost snapshot on each order item, operating expenses exclude
 * categories flagged excludeFromPnl (stock purchases reach P&L through COGS).
 */
@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryAdminService,
  ) {}

  range(from?: string, to?: string, defaultDays = 30): Range {
    return resolveRange(from, to, defaultDays);
  }

  // ---------------------------------------------------------------- building blocks
  private async pnlTotals(r: Range) {
    const [row] = await this.prisma.$queryRaw<PnlRow[]>`
      SELECT COUNT(*) AS orders,
             SUM(o.subtotal) AS "grossSales",
             SUM(o."discountAmount") AS discounts,
             SUM(o."shippingFee") AS shipping,
             SUM(o."taxAmount") AS vat,
             SUM((SELECT SUM(oi."costPrice" * oi.quantity) FROM order_items oi WHERE oi."orderId" = o.id)) AS cogs,
             SUM((SELECT SUM(oi.quantity) FROM order_items oi WHERE oi."orderId" = o.id)) AS units
      FROM orders o WHERE ${recognised(r)}`;
    const grossSales = D(row.grossSales);
    const discounts = D(row.discounts);
    const netSales = grossSales.minus(discounts);
    const shippingIncome = D(row.shipping);
    const revenue = netSales.plus(shippingIncome);
    const cogs = D(row.cogs);
    return { orderCount: Number(row.orders), unitsSold: Number(row.units ?? 0), grossSales, discounts, netSales, shippingIncome, revenue, cogs, vat: D(row.vat) };
  }

  private async expensesByCategory(r: Range) {
    const rows = await this.prisma.$queryRaw<
      { categoryId: string; code: string; nameEn: string; nameAr: string; excludeFromPnl: boolean; amount: Prisma.Decimal; count: bigint }[]
    >`
      SELECT c.id AS "categoryId", c.code, c."nameEn", c."nameAr", c."excludeFromPnl",
             COALESCE(SUM(e.amount), 0) AS amount, COUNT(e.id) AS count
      FROM expense_categories c
      LEFT JOIN expenses e ON e."categoryId" = c.id AND e."deletedAt" IS NULL AND e."expenseDate" BETWEEN ${ts(r.from)} AND ${ts(r.to)}
      GROUP BY c.id
      HAVING COUNT(e.id) > 0 OR c."isActive"
      ORDER BY amount DESC, c."sortOrder" ASC`;
    const operating = rows.filter((c) => !c.excludeFromPnl).reduce((s, c) => s.plus(c.amount), D(0));
    const excluded = rows.filter((c) => c.excludeFromPnl).reduce((s, c) => s.plus(c.amount), D(0));
    return { rows, operating, excluded };
  }

  private async operatingExpenses(r: Range) {
    const [row] = await this.prisma.$queryRaw<{ amount: Prisma.Decimal | null }[]>`
      SELECT SUM(e.amount) AS amount FROM expenses e JOIN expense_categories c ON c.id = e."categoryId"
      WHERE e."deletedAt" IS NULL AND c."excludeFromPnl" = false AND e."expenseDate" BETWEEN ${ts(r.from)} AND ${ts(r.to)}`;
    return D(row.amount);
  }

  // ---------------------------------------------------------------- dashboard
  async overview(r: Range) {
    const [pnl, opex, monthOpex, totalOrders, pendingOrders, totalCustomers, newCustomers, totalProducts, stock] = await Promise.all([
      this.pnlTotals(r),
      this.operatingExpenses(r),
      this.operatingExpenses({ from: startOfMonth(), to: new Date() }),
      this.prisma.order.count({ where: { placedAt: { gte: r.from, lte: r.to } } }),
      this.prisma.order.count({ where: { status: 'PENDING' } }),
      this.prisma.customer.count({ where: { deletedAt: null } }),
      this.prisma.customer.count({ where: { deletedAt: null, createdAt: { gte: r.from, lte: r.to } } }),
      this.prisma.product.count({ where: { deletedAt: null } }),
      this.prisma.$queryRaw<{ low: bigint; out: bigint }[]>`
        SELECT COUNT(*) FILTER (WHERE "stockQuantity" > 0 AND "stockQuantity" <= "minStockAlert") AS low,
               COUNT(*) FILTER (WHERE "stockQuantity" <= 0) AS out
        FROM products WHERE "deletedAt" IS NULL AND status <> 'ARCHIVED'`,
    ]);
    const grossProfit = pnl.revenue.minus(pnl.cogs);
    return {
      range: r,
      totalRevenue: money(pnl.revenue),
      recognisedOrders: pnl.orderCount,
      totalOrders,
      pendingOrders,
      totalCustomers,
      newCustomers,
      totalProducts,
      lowStockProducts: Number(stock[0].low),
      outOfStockProducts: Number(stock[0].out),
      totalExpenses: money(opex),
      monthlyExpenses: money(monthOpex),
      cogs: money(pnl.cogs),
      grossProfit: money(grossProfit),
      netProfit: money(grossProfit.minus(opex)),
      averageOrderValue: money(pnl.orderCount ? pnl.revenue.div(pnl.orderCount) : 0),
    };
  }

  /** Time series with empty buckets filled. Default spans: day 30d, week 12w, month 12m, year 5y. */
  async revenue(granularity: Granularity, from?: string, to?: string) {
    const r = this.range(from, to, DEFAULT_SPAN_DAYS[granularity]);
    const g = Prisma.raw(`'${granularity}'`); // whitelisted by the DTO
    const step = Prisma.raw(`'${STEP[granularity]}'`);
    const rows = await this.prisma.$queryRaw<
      { period: string; revenue: Prisma.Decimal; orders: bigint; expenses: Prisma.Decimal; cogs: Prisma.Decimal }[]
    >`
      WITH buckets AS (
        SELECT generate_series(date_trunc(${g}, ${ts(r.from)}), date_trunc(${g}, ${ts(r.to)}), ${step}::interval) AS b
      ),
      rev AS (
        SELECT date_trunc(${g}, o."deliveredAt") AS b,
               SUM(o.subtotal - o."discountAmount" + o."shippingFee") AS revenue,
               SUM((SELECT SUM(oi."costPrice" * oi.quantity) FROM order_items oi WHERE oi."orderId" = o.id)) AS cogs
        FROM orders o WHERE ${recognised(r)} GROUP BY 1
      ),
      ord AS (
        SELECT date_trunc(${g}, o."placedAt") AS b, COUNT(*) AS orders
        FROM orders o WHERE o."placedAt" BETWEEN ${ts(r.from)} AND ${ts(r.to)} GROUP BY 1
      ),
      exp AS (
        SELECT date_trunc(${g}, e."expenseDate") AS b, SUM(e.amount) AS expenses
        FROM expenses e JOIN expense_categories c ON c.id = e."categoryId"
        WHERE e."deletedAt" IS NULL AND c."excludeFromPnl" = false AND e."expenseDate" BETWEEN ${ts(r.from)} AND ${ts(r.to)}
        GROUP BY 1
      )
      SELECT to_char(buckets.b, 'YYYY-MM-DD') AS period,
             COALESCE(rev.revenue, 0) AS revenue, COALESCE(ord.orders, 0) AS orders,
             COALESCE(exp.expenses, 0) AS expenses, COALESCE(rev.cogs, 0) AS cogs
      FROM buckets
      LEFT JOIN rev ON rev.b = buckets.b
      LEFT JOIN ord ON ord.b = buckets.b
      LEFT JOIN exp ON exp.b = buckets.b
      ORDER BY buckets.b`;
    return rows.map((x) => {
      const gross = D(x.revenue).minus(x.cogs);
      return {
        period: x.period,
        revenue: money(x.revenue),
        orders: Number(x.orders),
        expenses: money(x.expenses),
        cogs: money(x.cogs),
        grossProfit: money(gross),
        netProfit: money(gross.minus(x.expenses)),
      };
    });
  }

  /** Best sellers among non-cancelled, non-returned orders placed in the range. */
  async topProducts(r: Range, limit = 5) {
    const rows = await this.prisma.$queryRaw<
      { productId: string; nameEn: string; nameAr: string; sku: string; quantity: bigint; revenue: Prisma.Decimal; imageUrl: string | null }[]
    >`
      SELECT p.id AS "productId", p."nameEn", p."nameAr", p.sku,
             SUM(oi.quantity) AS quantity, SUM(oi."totalPrice") AS revenue,
             (SELECT pi.url FROM product_images pi WHERE pi."productId" = p.id AND pi.role IN ('MAIN', 'HERO') ORDER BY pi."isPrimary" DESC, pi."sortOrder" ASC LIMIT 1) AS "imageUrl"
      FROM order_items oi
      JOIN orders o ON o.id = oi."orderId"
      JOIN products p ON p.id = oi."productId"
      WHERE o.status NOT IN ('CANCELLED', 'RETURNED') AND o."placedAt" BETWEEN ${ts(r.from)} AND ${ts(r.to)}
      GROUP BY p.id
      ORDER BY quantity DESC, revenue DESC
      LIMIT ${Math.min(50, Math.max(1, limit))}`;
    return rows.map((x) => ({ ...x, quantity: Number(x.quantity), revenue: money(x.revenue) }));
  }

  async topCategories(r: Range, limit = 6) {
    const rows = await this.prisma.$queryRaw<
      { categoryId: string; nameEn: string; nameAr: string; quantity: bigint; revenue: Prisma.Decimal; orders: bigint }[]
    >`
      SELECT c.id AS "categoryId", c."nameEn", c."nameAr",
             SUM(oi.quantity) AS quantity, SUM(oi."totalPrice") AS revenue, COUNT(DISTINCT o.id) AS orders
      FROM order_items oi
      JOIN orders o ON o.id = oi."orderId"
      JOIN products p ON p.id = oi."productId"
      JOIN categories c ON c.id = p."categoryId"
      WHERE o.status NOT IN ('CANCELLED', 'RETURNED') AND o."placedAt" BETWEEN ${ts(r.from)} AND ${ts(r.to)}
      GROUP BY c.id
      ORDER BY revenue DESC
      LIMIT ${Math.min(50, Math.max(1, limit))}`;
    return rows.map((x) => ({ ...x, quantity: Number(x.quantity), orders: Number(x.orders), revenue: money(x.revenue) }));
  }

  async orders(r: Range) {
    const where = { placedAt: { gte: r.from, lte: r.to } };
    const [byStatus, byMethod] = await Promise.all([
      this.prisma.order.groupBy({ by: ['status'], where, _count: true, _sum: { totalAmount: true } }),
      this.prisma.$queryRaw<
        { code: string; method: string; nameEn: string | null; nameAr: string | null; count: bigint; total: Prisma.Decimal }[]
      >`
        SELECT
          COALESCE(o."paymentMethodSnapshot"->>'code', o."paymentMethod"::text) AS code,
          MAX(o."paymentMethod"::text) AS method,
          MAX(o."paymentMethodSnapshot"->>'nameEn') AS "nameEn",
          MAX(o."paymentMethodSnapshot"->>'nameAr') AS "nameAr",
          COUNT(*) AS count,
          COALESCE(SUM(o."totalAmount"), 0) AS total
        FROM orders o
        WHERE o."placedAt" BETWEEN ${ts(r.from)} AND ${ts(r.to)}
        GROUP BY 1
        ORDER BY total DESC`,
    ]);
    return {
      range: r,
      total: byStatus.reduce((n, s) => n + s._count, 0),
      byStatus: byStatus.map((s) => ({ status: s.status, count: s._count, total: money(s._sum.totalAmount) })),
      byPaymentMethod: byMethod.map((m) => ({
        method: m.method,
        code: m.code,
        nameEn: m.nameEn,
        nameAr: m.nameAr,
        count: Number(m.count),
        total: money(m.total),
      })),
    };
  }

  async customers(r: Range) {
    const days = (r.to.getTime() - r.from.getTime()) / 86_400_000;
    const g = Prisma.raw(days > 92 ? `'month'` : `'day'`);
    const step = Prisma.raw(days > 92 ? `'1 month'` : `'1 day'`);
    const [total, active, suspended, newInRange, series] = await Promise.all([
      this.prisma.customer.count({ where: { deletedAt: null } }),
      this.prisma.customer.count({ where: { deletedAt: null, status: 'ACTIVE' } }),
      this.prisma.customer.count({ where: { deletedAt: null, status: 'SUSPENDED' } }),
      this.prisma.customer.count({ where: { deletedAt: null, createdAt: { gte: r.from, lte: r.to } } }),
      this.prisma.$queryRaw<{ period: string; count: bigint }[]>`
        WITH buckets AS (SELECT generate_series(date_trunc(${g}, ${ts(r.from)}), date_trunc(${g}, ${ts(r.to)}), ${step}::interval) AS b)
        SELECT to_char(buckets.b, 'YYYY-MM-DD') AS period, COUNT(c.id) AS count
        FROM buckets LEFT JOIN customers c ON date_trunc(${g}, c."createdAt") = buckets.b AND c."deletedAt" IS NULL
        GROUP BY buckets.b ORDER BY buckets.b`,
    ]);
    return { range: r, total, active, suspended, newInRange, series: series.map((s) => ({ period: s.period, count: Number(s.count) })) };
  }

  async inventorySnapshot() {
    const [summary, alerts] = await Promise.all([this.inventory.summary(), this.inventory.alerts()]);
    const lowStock = [...alerts.outOfStock, ...alerts.lowStock].slice(0, 8).map((p) => ({
      productId: p.id,
      variantId: null,
      sku: p.sku,
      nameEn: p.nameEn,
      nameAr: p.nameAr,
      image: p.image,
      stockQuantity: p.stockQuantity,
      availableQuantity: p.availableQuantity,
      minStockAlert: p.minStockAlert,
      stockStatus: p.stockStatus,
    }));
    return {
      totalSkus: summary.totalProducts,
      totalUnits: summary.totalUnits,
      reservedUnits: summary.reservedUnits,
      stockValue: summary.stockValueAtCost,
      retailValue: summary.stockValueAtRetail,
      lowStockCount: summary.lowStockCount,
      outOfStockCount: summary.outOfStockCount,
      lowStock,
    };
  }

  async recent() {
    const [orders, customers, activities] = await Promise.all([
      this.prisma.order.findMany({ include: ORDER_LIST_INCLUDE, orderBy: { placedAt: 'desc' }, take: 5 }),
      this.prisma.customer.findMany({
        where: { deletedAt: null },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: { id: true, fullName: true, email: true, phone: true, avatar: true, city: true, createdAt: true, totalSpend: true, orderCount: true, status: true },
      }),
      this.prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 8, include: { user: { select: { id: true, fullName: true, email: true } } } }),
    ]);
    return {
      orders: orders.map(shapeOrderRow),
      customers: customers.map((c) => ({ ...c, totalSpend: money(c.totalSpend) })),
      activities: activities.map(({ oldValues: _o, newValues: _n, userAgent: _u, ...a }) => a),
    };
  }

  // ---------------------------------------------------------------- reports
  async profitLoss(r: Range) {
    const [pnl, exp, refunds] = await Promise.all([
      this.pnlTotals(r),
      this.expensesByCategory(r),
      this.prisma.payment.aggregate({ where: { type: 'REFUND', status: 'SUCCEEDED', processedAt: { gte: r.from, lte: r.to } }, _sum: { amount: true } }),
    ]);
    const grossProfit = pnl.revenue.minus(pnl.cogs);
    const netProfit = grossProfit.minus(exp.operating);
    return {
      from: r.from,
      to: r.to,
      orderCount: pnl.orderCount,
      unitsSold: pnl.unitsSold,
      grossSales: money(pnl.grossSales),
      discounts: money(pnl.discounts),
      netSales: money(pnl.netSales),
      shippingIncome: money(pnl.shippingIncome),
      revenue: money(pnl.revenue),
      cogs: money(pnl.cogs),
      grossProfit: money(grossProfit),
      grossMargin: pct(grossProfit, pnl.revenue),
      operatingExpenses: money(exp.operating),
      excludedPurchases: money(exp.excluded),
      netProfit: money(netProfit),
      netMargin: pct(netProfit, pnl.revenue),
      vatCollected: money(pnl.vat),
      refunds: money(refunds._sum.amount),
      expensesByCategory: exp.rows
        .filter((c) => D(c.amount).greaterThan(0))
        .map((c) => ({ categoryId: c.categoryId, code: c.code, nameEn: c.nameEn, nameAr: c.nameAr, amount: money(c.amount), excludeFromPnl: c.excludeFromPnl })),
    };
  }

  async expensesReport(r: Range) {
    const [exp, byMonth] = await Promise.all([
      this.expensesByCategory(r),
      this.prisma.$queryRaw<{ period: string; amount: Prisma.Decimal; operating: Prisma.Decimal }[]>`
        WITH buckets AS (SELECT generate_series(date_trunc('month', ${ts(r.from)}), date_trunc('month', ${ts(r.to)}), '1 month'::interval) AS b)
        SELECT to_char(buckets.b, 'YYYY-MM') AS period,
               COALESCE(SUM(e.amount), 0) AS amount,
               COALESCE(SUM(e.amount) FILTER (WHERE c."excludeFromPnl" = false), 0) AS operating
        FROM buckets
        LEFT JOIN expenses e ON date_trunc('month', e."expenseDate") = buckets.b AND e."deletedAt" IS NULL AND e."expenseDate" BETWEEN ${ts(r.from)} AND ${ts(r.to)}
        LEFT JOIN expense_categories c ON c.id = e."categoryId"
        GROUP BY buckets.b ORDER BY buckets.b`,
    ]);
    return {
      from: r.from,
      to: r.to,
      total: money(exp.operating.plus(exp.excluded)),
      operatingTotal: money(exp.operating),
      excludedTotal: money(exp.excluded),
      byCategory: exp.rows.map((c) => ({ ...c, amount: money(c.amount), count: Number(c.count) })),
      byMonth: byMonth.map((m) => ({ period: m.period, amount: money(m.amount), operating: money(m.operating) })),
    };
  }

  async salesReport(r: Range) {
    const [pnl, byMethod, byMonth, top] = await Promise.all([
      this.pnlTotals(r),
      this.prisma.$queryRaw<
        { code: string; method: string; nameEn: string | null; nameAr: string | null; orders: bigint; revenue: Prisma.Decimal }[]
      >`
        SELECT
          COALESCE(o."paymentMethodSnapshot"->>'code', o."paymentMethod"::text) AS code,
          MAX(o."paymentMethod"::text) AS method,
          MAX(o."paymentMethodSnapshot"->>'nameEn') AS "nameEn",
          MAX(o."paymentMethodSnapshot"->>'nameAr') AS "nameAr",
          COUNT(*) AS orders,
          SUM(o.subtotal - o."discountAmount" + o."shippingFee") AS revenue
        FROM orders o WHERE ${recognised(r)} GROUP BY 1 ORDER BY revenue DESC`,
      this.prisma.$queryRaw<{ period: string; orders: bigint; revenue: Prisma.Decimal }[]>`
        WITH buckets AS (SELECT generate_series(date_trunc('month', ${ts(r.from)}), date_trunc('month', ${ts(r.to)}), '1 month'::interval) AS b)
        SELECT to_char(buckets.b, 'YYYY-MM') AS period, COUNT(o.id) AS orders,
               COALESCE(SUM(o.subtotal - o."discountAmount" + o."shippingFee"), 0) AS revenue
        FROM buckets LEFT JOIN orders o ON date_trunc('month', o."deliveredAt") = buckets.b AND ${recognised(r)}
        GROUP BY buckets.b ORDER BY buckets.b`,
      this.prisma.$queryRaw<{ productId: string; nameEn: string; nameAr: string; sku: string; quantity: bigint; revenue: Prisma.Decimal }[]>`
        SELECT oi."productId", MAX(oi."productNameEn") AS "nameEn", MAX(oi."productNameAr") AS "nameAr", MAX(oi.sku) AS sku,
               SUM(oi.quantity) AS quantity, SUM(oi."totalPrice") AS revenue
        FROM order_items oi JOIN orders o ON o.id = oi."orderId"
        WHERE ${recognised(r)}
        GROUP BY oi."productId" ORDER BY revenue DESC LIMIT 10`,
    ]);
    return {
      from: r.from,
      to: r.to,
      orderCount: pnl.orderCount,
      unitsSold: pnl.unitsSold,
      grossSales: money(pnl.grossSales),
      discounts: money(pnl.discounts),
      netSales: money(pnl.netSales),
      shippingIncome: money(pnl.shippingIncome),
      revenue: money(pnl.revenue),
      averageOrderValue: money(pnl.orderCount ? pnl.revenue.div(pnl.orderCount) : 0),
      byPaymentMethod: byMethod.map((m) => ({
        method: m.method,
        code: m.code,
        nameEn: m.nameEn,
        nameAr: m.nameAr,
        orders: Number(m.orders),
        revenue: money(m.revenue),
      })),
      byMonth: byMonth.map((m) => ({ period: m.period, orders: Number(m.orders), revenue: money(m.revenue) })),
      topProducts: top.map((p) => ({ ...p, quantity: Number(p.quantity), revenue: money(p.revenue) })),
    };
  }
}
