import type { Money } from "@/types/api";
import type { Order, OrderStatus, PaymentMethod, PaymentStatus } from "@/types/models";

/** Order detail as returned by GET /admin/orders/:id */
export type OrderDetail = Order & { balanceDue?: Money };

export interface InvoiceStore {
  storeNameEn?: string;
  storeNameAr?: string;
  currency?: string;
  taxRatePercent?: number;
  vatNumber?: string | null;
  commercialRegistration?: string | null;
  addressEn?: string | null;
  addressAr?: string | null;
  logoUrl?: string | null;
  [key: string]: unknown;
}

export interface InvoicePayload {
  order: OrderDetail;
  store?: InvoiceStore;
  contact?: { email?: string; phone?: string; whatsapp?: string; [key: string]: unknown };
}

export const ORDER_STATUSES: OrderStatus[] = ["PENDING", "CONFIRMED", "PROCESSING", "SHIPPED", "DELIVERED", "CANCELLED", "RETURNED"];
export const PAYMENT_STATUSES: PaymentStatus[] = ["UNPAID", "PENDING", "PAID", "PARTIALLY_REFUNDED", "REFUNDED", "FAILED"];
export const PAYMENT_METHODS: PaymentMethod[] = ["CASH_ON_DELIVERY", "CREDIT_CARD", "APPLE_PAY", "BANK_TRANSFER", "TABBY", "TAMARA"];

/** Fallback when the backend does not send allowedTransitions. Mirrors the server lifecycle. */
const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["PROCESSING", "CANCELLED"],
  PROCESSING: ["SHIPPED", "CANCELLED"],
  SHIPPED: ["DELIVERED", "RETURNED"],
  DELIVERED: ["RETURNED"],
  CANCELLED: [],
  RETURNED: [],
};

export function allowedTransitions(order: Pick<Order, "status" | "allowedTransitions">): OrderStatus[] {
  return order.allowedTransitions ?? TRANSITIONS[order.status] ?? [];
}

/** Statuses offered in the "update status" dialog (cancel/return have dedicated flows). */
export function forwardTransitions(order: Pick<Order, "status" | "allowedTransitions">): OrderStatus[] {
  return allowedTransitions(order).filter((s) => s !== "CANCELLED" && s !== "RETURNED");
}

const n = (v: string | number | null | undefined) => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};

/** Money helpers in cents to avoid float drift. */
export function cents(v: string | number | null | undefined) {
  return Math.round(n(v) * 100);
}

export function fromCents(c: number) {
  return (Math.max(0, c) / 100).toFixed(2);
}

export function balanceDue(order: OrderDetail): string {
  if (order.balanceDue !== undefined && order.balanceDue !== null) return order.balanceDue;
  return fromCents(cents(order.totalAmount) - cents(order.paidAmount));
}

export function refundable(order: Order): string {
  return fromCents(cents(order.paidAmount) - cents(order.refundedAmount));
}

/** Single-line shipping address for tables/cards. */
export function addressLines(a: Order["shippingAddress"] | null | undefined): string[] {
  if (!a) return [];
  const recipient = (a.recipientName ?? a.recipient) as string | undefined;
  return [
    recipient,
    a.phone,
    [a.street, a.buildingNo].filter(Boolean).join(" "),
    [a.district, a.city].filter(Boolean).join(", "),
    [a.postalCode, a.country].filter(Boolean).join(" "),
    a.notes ?? undefined,
  ].filter((x): x is string => !!x && String(x).trim() !== "");
}
