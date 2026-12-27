import { api } from "@/lib/api-client";
import type { ListParams, Money, PageMeta, Paginated } from "@/types/api";
import type { Expense, ExpenseCategory, PurchaseOrder, PurchaseOrderItem, SettlementMethod, Supplier, SupplierPayment } from "@/types/models";

// ---------- Suppliers ----------
export interface SupplierInput {
  name: string;
  companyName?: string;
  contactPerson?: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  country?: string;
  taxNumber?: string;
  notes?: string;
  isActive?: boolean;
}

export interface SupplierPaymentInput {
  amount: string;
  method: SettlementMethod;
  purchaseOrderId?: string;
  reference?: string;
  notes?: string;
  paidAt?: string;
}

/** Balance fields the API merges into every supplier row (payable = value of goods received). */
export interface SupplierBalance {
  totalPurchased?: Money;
  totalOrdered?: Money;
  totalPaid?: Money;
  outstandingBalance?: Money;
  purchaseOrderCount?: number;
}

export type SupplierRow = Supplier & SupplierBalance;

export interface SupplierProductSupplied {
  id: string;
  sku: string;
  nameEn: string;
  nameAr: string;
  quantity: number;
  lastUnitCost: Money;
  lastPurchasedAt: string;
}

export interface SupplierDetail extends SupplierRow {
  purchaseOrders: Array<PurchaseOrder & { paidAmount?: Money }>;
  payments: SupplierPayment[];
  productsSupplied: SupplierProductSupplied[];
}

export const suppliersService = {
  list: (params: ListParams) => api.page<SupplierRow>("/admin/suppliers", params),
  get: (id: string) => api.get<SupplierDetail>(`/admin/suppliers/${id}`),
  create: (body: SupplierInput) => api.post<Supplier>("/admin/suppliers", body),
  update: (id: string, body: Partial<SupplierInput>) => api.put<Supplier>(`/admin/suppliers/${id}`, body),
  remove: (id: string) => api.delete<unknown>(`/admin/suppliers/${id}`),
  /** Returns every payment of the supplier (not paginated). */
  payments: (id: string) => api.get<SupplierPayment[]>(`/admin/suppliers/${id}/payments`),
  addPayment: (id: string, body: SupplierPaymentInput) => api.post<SupplierPayment>(`/admin/suppliers/${id}/payments`, body),
  report: (params: ListParams = {}) => api.get<unknown>("/admin/suppliers/report", params),
  export: (params: ListParams, format: "csv" | "xlsx" = "xlsx") =>
    api.download("/admin/suppliers/export", { ...params, format }, `suppliers.${format}`),
};

// ---------- Purchase orders ----------
export interface PurchaseOrderItemInput {
  productId: string;
  variantId?: string;
  quantityOrdered: number;
  unitCost: string;
}

export interface PurchaseOrderInput {
  supplierId: string;
  expectedDelivery?: string;
  notes?: string;
  shippingCost?: string;
  taxAmount?: string;
  items: PurchaseOrderItemInput[];
}

export type PurchaseOrderRow = PurchaseOrder & { paidAmount?: Money; outstandingAmount?: Money };

export interface PurchaseOrderDetail extends PurchaseOrderRow {
  supplier?: { id: string; name: string; companyName?: string | null; email?: string | null; phone?: string | null } | null;
  items: Array<
    PurchaseOrderItem & {
      quantityRemaining: number;
      product?: (PurchaseOrderItem["product"] & { images?: Array<{ url: string }> }) | null;
    }
  >;
}

export const purchaseOrdersService = {
  list: (params: ListParams) => api.page<PurchaseOrderRow>("/admin/purchase-orders", params),
  get: (id: string) => api.get<PurchaseOrderDetail>(`/admin/purchase-orders/${id}`),
  create: (body: PurchaseOrderInput) => api.post<PurchaseOrderDetail>("/admin/purchase-orders", body),
  update: (id: string, body: Partial<PurchaseOrderInput>) => api.put<PurchaseOrderDetail>(`/admin/purchase-orders/${id}`, body),
  approve: (id: string) => api.post<PurchaseOrderDetail>(`/admin/purchase-orders/${id}/approve`),
  receive: (id: string, items: Array<{ itemId: string; quantity: number }>, notes?: string) =>
    api.post<PurchaseOrderDetail>(`/admin/purchase-orders/${id}/receive`, { items, notes }),
  cancel: (id: string, reason?: string) => api.post<PurchaseOrderDetail>(`/admin/purchase-orders/${id}/cancel`, { reason }),
};

// ---------- Expenses ----------
export interface ExpenseInput {
  categoryId: string;
  title: string;
  description?: string;
  vendor?: string;
  reference?: string;
  amount: string;
  receiptUrl?: string | null;
  paymentMethod: SettlementMethod;
  expenseDate: string;
}

export interface ExpenseCategoryInput {
  code: string;
  nameEn: string;
  nameAr: string;
  excludeFromPnl?: boolean;
  isActive?: boolean;
  sortOrder?: number;
}

/** The expenses list adds the sum over the whole filter to `meta`. */
export type ExpensesPage = Paginated<Expense> & { meta: PageMeta & { totalAmount?: Money } };

export const expensesService = {
  list: (params: ListParams) => api.page<Expense>("/admin/expenses", params) as Promise<ExpensesPage>,
  get: (id: string) => api.get<Expense>(`/admin/expenses/${id}`),
  create: (body: ExpenseInput) => api.post<Expense>("/admin/expenses", body),
  update: (id: string, body: Partial<ExpenseInput>) => api.put<Expense>(`/admin/expenses/${id}`, body),
  remove: (id: string) => api.delete<unknown>(`/admin/expenses/${id}`),
  export: (params: ListParams, format: "csv" | "xlsx" = "csv") =>
    api.download("/admin/expenses/export", { ...params, format }, `expenses.${format}`),
  categories: (params: { isActive?: boolean } = {}) => api.get<ExpenseCategory[]>("/admin/expense-categories", params),
  createCategory: (body: ExpenseCategoryInput) => api.post<ExpenseCategory>("/admin/expense-categories", body),
  updateCategory: (id: string, body: Partial<ExpenseCategoryInput>) => api.put<ExpenseCategory>(`/admin/expense-categories/${id}`, body),
  removeCategory: (id: string) => api.delete<unknown>(`/admin/expense-categories/${id}`),
};
