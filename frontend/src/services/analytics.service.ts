import { api } from "@/lib/api-client";
import type { Money } from "@/types/api";

export type Granularity = "day" | "week" | "month" | "year";

export interface RangeQuery {
  from?: string;
  to?: string;
  [key: string]: string | number | undefined;
}

/** Shapes below are defensive: every field is optional so partial backends still render. */
export interface OverviewKpis {
  totalRevenue?: Money;
  totalOrders?: number;
  totalCustomers?: number;
  totalProducts?: number;
  lowStockProducts?: number;
  outOfStockProducts?: number;
  pendingOrders?: number;
  monthlyExpenses?: Money;
  netProfit?: Money;
  grossProfit?: Money;
  totalExpenses?: Money;
  cogs?: Money;
  newCustomers?: number;
  averageOrderValue?: Money;
  range?: { from: string; to: string };
  [key: string]: unknown;
}

export interface OrdersAnalytics {
  total?: number;
  byStatus?: Array<{ status: string; count: number; total?: Money }>;
  byPaymentMethod?: Array<{ method: string; code?: string; nameEn?: string | null; nameAr?: string | null; count: number; total?: Money }>;
}

export interface CustomersAnalytics {
  total?: number;
  newInRange?: number;
  active?: number;
  suspended?: number;
  series?: Array<{ period: string; count: number }>;
}

export interface LowStockItem {
  productId: string;
  variantId?: string | null;
  sku: string;
  nameEn: string;
  nameAr: string;
  image?: string | null;
  availableQuantity: number;
  minStockAlert: number;
  stockStatus?: "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK";
}

export interface InventoryAnalytics {
  totalSkus?: number;
  totalUnits?: number;
  reservedUnits?: number;
  stockValue?: Money;
  retailValue?: Money;
  lowStockCount?: number;
  outOfStockCount?: number;
  lowStock?: LowStockItem[];
}

export interface RecentActivity {
  orders?: Array<{
    id: string;
    orderNumber: string;
    status: string;
    paymentStatus?: string;
    totalAmount: Money;
    placedAt: string;
    customer?: { id: string; fullName: string } | null;
  }>;
  customers?: Array<{ id: string; fullName: string; email?: string; phone?: string; createdAt: string; totalSpend?: Money; orderCount?: number }>;
  activities?: Array<{
    id: string;
    action: string;
    entityType: string;
    entityId?: string | null;
    createdAt: string;
    userEmail?: string | null;
    user?: { id: string; fullName: string; email: string } | null;
  }>;
}

export interface RevenuePoint {
  period: string;
  revenue?: Money | number;
  orders?: number;
  expenses?: Money | number;
  netProfit?: Money | number;
  grossProfit?: Money | number;
  cogs?: Money | number;
  [key: string]: unknown;
}

export interface TopProduct {
  productId?: string;
  id?: string;
  nameEn?: string;
  nameAr?: string;
  sku?: string;
  quantity?: number;
  unitsSold?: number;
  revenue?: Money | number;
  imageUrl?: string | null;
}

export interface TopCategory {
  categoryId?: string;
  id?: string;
  nameEn?: string;
  nameAr?: string;
  revenue?: Money | number;
  quantity?: number;
  unitsSold?: number;
  orders?: number;
}

export interface ProfitLoss {
  from?: string;
  to?: string;
  orderCount?: number;
  grossSales?: Money;
  discounts?: Money;
  netSales?: Money;
  shippingIncome?: Money;
  revenue?: Money;
  cogs?: Money;
  grossProfit?: Money;
  grossMargin?: number | string;
  operatingExpenses?: Money;
  excludedPurchases?: Money;
  netProfit?: Money;
  netMargin?: number | string;
  vatCollected?: Money;
  refunds?: Money;
  expensesByCategory?: Array<{ code?: string; nameEn?: string; nameAr?: string; amount?: Money; excludeFromPnl?: boolean }>;
  [key: string]: unknown;
}

export const analyticsService = {
  overview: (q: RangeQuery = {}) => api.get<OverviewKpis>("/admin/analytics/overview", q),
  revenue: (granularity: Granularity, q: RangeQuery = {}) => api.get<RevenuePoint[] | { series: RevenuePoint[] }>("/admin/analytics/revenue", { granularity, ...q }),
  topProducts: (q: RangeQuery = {}) => api.get<TopProduct[]>("/admin/analytics/top-products", { limit: 5, ...q }),
  topCategories: (q: RangeQuery = {}) => api.get<TopCategory[]>("/admin/analytics/top-categories", { limit: 6, ...q }),
  customers: (q: RangeQuery = {}) => api.get<CustomersAnalytics>("/admin/analytics/customers", q),
  orders: (q: RangeQuery = {}) => api.get<OrdersAnalytics>("/admin/analytics/orders", q),
  inventory: () => api.get<InventoryAnalytics>("/admin/analytics/inventory"),
  recent: () => api.get<RecentActivity>("/admin/analytics/recent"),
};

/** The revenue endpoint returns an array; tolerate a `{ series }` wrapper too. */
export function revenueSeries(data: RevenuePoint[] | { series: RevenuePoint[] } | undefined): RevenuePoint[] {
  if (!data) return [];
  return Array.isArray(data) ? data : data.series ?? [];
}

export interface ExpenseReport {
  from?: string;
  to?: string;
  total?: Money;
  operatingTotal?: Money;
  excludedTotal?: Money;
  byCategory?: Array<{ categoryId?: string; code?: string; nameEn?: string; nameAr?: string; amount?: Money; count?: number; excludeFromPnl?: boolean }>;
  byMonth?: Array<{ period: string; amount?: Money; operating?: Money }>;
}

export interface SalesReport {
  from?: string;
  to?: string;
  orderCount?: number;
  unitsSold?: number;
  netSales?: Money;
  revenue?: Money;
  averageOrderValue?: Money;
  byPaymentMethod?: Array<{ method: string; code?: string; nameEn?: string | null; nameAr?: string | null; orders?: number; revenue?: Money }>;
  topProducts?: Array<{ productId?: string; nameEn?: string; nameAr?: string; sku?: string; quantity?: number; revenue?: Money }>;
  byMonth?: Array<{ period: string; orders?: number; revenue?: Money }>;
}

export const reportsService = {
  profitLoss: (q: RangeQuery) => api.get<ProfitLoss>("/admin/reports/profit-loss", q),
  expenses: (q: RangeQuery) => api.get<ExpenseReport>("/admin/reports/expenses", q),
  sales: (q: RangeQuery) => api.get<SalesReport>("/admin/reports/sales", q),
  export: (report: "profit-loss" | "expenses" | "sales", q: RangeQuery, format: "csv" | "xlsx" = "csv") =>
    api.download(`/admin/reports/${report}/export`, { ...q, format }, `${report}.${format}`),
};
