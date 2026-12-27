import { api } from "@/lib/api-client";
import type { ListParams } from "@/types/api";
import type {
  Coupon,
  CouponUsage,
  Customer,
  CustomerNote,
  Order,
  OrderStatus,
  PaymentMethod,
  Payment,
  CustomerStatus,
} from "@/types/models";

// ---------- Customers ----------
export const customersService = {
  list: (params: ListParams) => api.page<Customer>("/admin/customers", params),
  get: (id: string) => api.get<Customer>(`/admin/customers/${id}`),
  update: (id: string, body: { fullName?: string; email?: string; phone?: string; city?: string | null; avatar?: string | null }) =>
    api.put<Customer>(`/admin/customers/${id}`, body),
  setStatus: (id: string, status: CustomerStatus) => api.patch<Customer>(`/admin/customers/${id}/status`, { status }),
  remove: (id: string) => api.delete<unknown>(`/admin/customers/${id}`),
  orders: (id: string, params: ListParams) => api.page<Order>(`/admin/customers/${id}/orders`, params),
  notes: (id: string) => api.get<CustomerNote[]>(`/admin/customers/${id}/notes`),
  addNote: (id: string, body: string) => api.post<CustomerNote>(`/admin/customers/${id}/notes`, { body }),
  export: (params: ListParams, format: "csv" | "xlsx" = "csv") =>
    api.download("/admin/customers/export", { ...params, format }, `customers.${format}`),
};

// ---------- Orders ----------
export interface InvoiceData {
  order: Order;
  store?: Record<string, unknown>;
  [key: string]: unknown;
}

export const ordersService = {
  list: (params: ListParams) => api.page<Order>("/admin/orders", params),
  get: (id: string) => api.get<Order>(`/admin/orders/${id}`),
  updateStatus: (id: string, body: { status: OrderStatus; note?: string; trackingNumber?: string }) =>
    api.patch<Order>(`/admin/orders/${id}/status`, body),
  cancel: (id: string, reason: string) => api.post<Order>(`/admin/orders/${id}/cancel`, { reason }),
  recordPayment: (
    id: string,
    body: { amount: string; paymentMethodId?: string | null; method?: PaymentMethod; transactionRef?: string; notes?: string },
  ) => api.post<Payment>(`/admin/orders/${id}/payments`, body),
  refund: (id: string, body: { amount: string; reason: string; restock?: boolean; markReturned?: boolean }) =>
    api.post<Order>(`/admin/orders/${id}/refunds`, body),
  updateNotes: (id: string, body: { adminNotes?: string; trackingNumber?: string }) => api.put<Order>(`/admin/orders/${id}/notes`, body),
  invoice: (id: string) => api.get<InvoiceData | Order>(`/admin/orders/${id}/invoice`),
  export: (params: ListParams, format: "csv" | "xlsx" = "csv") =>
    api.download("/admin/orders/export", { ...params, format }, `orders.${format}`),
};

// ---------- Coupons ----------
export interface CouponInput {
  code: string;
  descriptionEn?: string;
  descriptionAr?: string;
  discountType: Coupon["discountType"];
  discountValue: string;
  minOrderAmount?: string;
  maxDiscount?: string | null;
  usageLimit?: number | null;
  perCustomerLimit?: number | null;
  startDate: string;
  endDate: string;
  isActive?: boolean;
}

export const couponsService = {
  list: (params: ListParams) => api.page<Coupon>("/admin/coupons", params),
  get: (id: string) => api.get<Coupon>(`/admin/coupons/${id}`),
  create: (body: CouponInput) => api.post<Coupon>("/admin/coupons", body),
  update: (id: string, body: Partial<CouponInput>) => api.put<Coupon>(`/admin/coupons/${id}`, body),
  remove: (id: string) => api.delete<unknown>(`/admin/coupons/${id}`),
  usages: (id: string, params: ListParams) => api.page<CouponUsage>(`/admin/coupons/${id}/usages`, params),
  /** Dry-run validation (ignores per-customer limits). */
  preview: (body: { code: string; subtotal: string }) => api.post<CouponPreview>("/admin/coupons/preview", body),
};

export interface CouponPreview {
  valid: boolean;
  reason?: "NOT_FOUND" | "INACTIVE" | "NOT_STARTED" | "EXPIRED" | "MIN_ORDER" | "USAGE_LIMIT";
  message?: string;
  code: string;
  subtotal: string;
  discountAmount: string;
  totalAfterDiscount: string;
}
