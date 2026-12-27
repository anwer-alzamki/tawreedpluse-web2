import { z } from "zod";
import { money } from "./catalog.schema";

const PAYMENT_METHODS = ["CASH_ON_DELIVERY", "CREDIT_CARD", "APPLE_PAY", "BANK_TRANSFER", "TABBY", "TAMARA"] as const;
const ORDER_STATUSES = ["PENDING", "CONFIRMED", "PROCESSING", "SHIPPED", "DELIVERED", "CANCELLED", "RETURNED"] as const;

// ---------- Orders ----------
export const orderStatusSchema = z.object({
  status: z.enum(ORDER_STATUSES),
  note: z.string().trim().max(500).optional(),
  trackingNumber: z.string().trim().max(100).optional(),
});
export type OrderStatusValues = z.infer<typeof orderStatusSchema>;

export const cancelOrderSchema = z.object({
  reason: z.string().trim().min(3, "At least 3 characters").max(500),
});
export type CancelOrderValues = z.infer<typeof cancelOrderSchema>;

export const paymentSchema = z
  .object({
    amount: money.refine((v) => Number(v) > 0, "Amount must be greater than 0"),
    paymentMethodId: z.string().trim().optional(),
    method: z.enum(PAYMENT_METHODS).optional(),
    transactionRef: z.string().trim().max(120).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .refine((v) => Boolean(v.paymentMethodId || v.method), {
    path: ["paymentMethodId"],
    message: "Select a payment method",
  });
export type PaymentValues = z.infer<typeof paymentSchema>;

export const refundSchema = z
  .object({
    amount: money,
    reason: z.string().trim().min(3, "At least 3 characters").max(500),
    restock: z.boolean(),
    markReturned: z.boolean(),
  })
  .refine((v) => Number(v.amount) > 0 || v.markReturned, {
    path: ["amount"],
    message: "Enter an amount, or mark the order as returned",
  });
export type RefundValues = z.infer<typeof refundSchema>;

export const orderNotesSchema = z.object({
  adminNotes: z.string().max(2000).optional(),
  trackingNumber: z.string().trim().max(100).optional(),
});
export type OrderNotesValues = z.infer<typeof orderNotesSchema>;

// ---------- Customers ----------
export const customerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email("Enter a valid email").max(160),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()-]{7,20}$/, "Enter a valid phone number"),
  city: z.string().trim().max(80).optional(),
  avatar: z.string().nullable().optional(),
});
export type CustomerValues = z.infer<typeof customerSchema>;

export const customerNoteSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});
export type CustomerNoteValues = z.infer<typeof customerNoteSchema>;
