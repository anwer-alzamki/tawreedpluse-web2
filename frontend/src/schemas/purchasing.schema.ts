import { z } from "zod";
import { money, optionalMoney } from "./catalog.schema";

const SETTLEMENT = ["CASH", "BANK_TRANSFER", "CARD", "CHEQUE", "OTHER"] as const;

const optionalText = (max: number) => z.string().trim().max(max).optional();

export const supplierSchema = z.object({
  name: z.string().trim().min(2).max(120),
  companyName: optionalText(160),
  contactPerson: optionalText(120),
  phone: optionalText(30),
  email: z.string().trim().email("Enter a valid email").max(160).or(z.literal("")),
  address: optionalText(300),
  city: optionalText(80),
  country: optionalText(80),
  taxNumber: optionalText(40),
  notes: optionalText(2000),
  isActive: z.boolean(),
});
export type SupplierValues = z.infer<typeof supplierSchema>;

export const supplierPaymentSchema = z.object({
  amount: money.refine((v) => Number(v) > 0, "Amount must be greater than 0"),
  method: z.enum(SETTLEMENT),
  purchaseOrderId: z.string().optional(),
  reference: optionalText(100),
  notes: optionalText(500),
  paidAt: z.string().min(1, "Required"),
});
export type SupplierPaymentValues = z.infer<typeof supplierPaymentSchema>;

export const purchaseLineSchema = z.object({
  productId: z.string().min(1, "Required"),
  variantId: z.string().optional(),
  hasVariants: z.boolean(),
  label: z.string(),
  sku: z.string(),
  quantityOrdered: z.coerce.number().int().min(1).max(1_000_000),
  unitCost: money,
});

export const purchaseOrderSchema = z
  .object({
    supplierId: z.string().min(1, "Required"),
    expectedDelivery: z.string().optional(),
    notes: optionalText(2000),
    shippingCost: optionalMoney,
    taxAmount: optionalMoney,
    items: z.array(purchaseLineSchema).min(1, "Add at least one line item"),
  })
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    v.items.forEach((item, i) => {
      if (item.hasVariants && !item.variantId) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["items", i, "variantId"], message: "Required" });
      }
      const key = `${item.productId}:${item.variantId ?? ""}`;
      if (seen.has(key)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["items", i, "productId"], message: "Duplicate line" });
      seen.add(key);
    });
  });
export type PurchaseOrderValues = z.infer<typeof purchaseOrderSchema>;
export type PurchaseLineValues = z.infer<typeof purchaseLineSchema>;

export const expenseSchema = z.object({
  categoryId: z.string().min(1, "Required"),
  title: z.string().trim().min(2).max(160),
  description: optionalText(2000),
  vendor: optionalText(160),
  reference: optionalText(100),
  amount: money.refine((v) => Number(v) > 0, "Amount must be greater than 0"),
  receiptUrl: z.string().nullable().optional(),
  paymentMethod: z.enum(SETTLEMENT),
  expenseDate: z.string().min(1, "Required"),
});
export type ExpenseValues = z.infer<typeof expenseSchema>;

export const expenseCategorySchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Z][A-Z0-9_]{1,39}$/, "UPPER_SNAKE_CASE, 2–40 characters"),
  nameEn: z.string().trim().min(2).max(80),
  nameAr: z.string().trim().min(2).max(80),
  excludeFromPnl: z.boolean(),
  isActive: z.boolean(),
  sortOrder: z.coerce.number().int().min(0).max(10_000),
});
export type ExpenseCategoryValues = z.infer<typeof expenseCategorySchema>;
