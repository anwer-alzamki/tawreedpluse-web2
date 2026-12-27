import { z } from "zod";
import { money, optionalMoney } from "./catalog.schema";

const optionalCount = z
  .string()
  .trim()
  .regex(/^[1-9]\d{0,6}$/, "Enter a whole number ≥ 1")
  .or(z.literal(""));

export const couponSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_-]{3,30}$/, "3–30 characters: A–Z, 0–9, _ or -"),
    descriptionEn: z.string().max(300).optional(),
    descriptionAr: z.string().max(300).optional(),
    discountType: z.enum(["PERCENTAGE", "FIXED"]),
    discountValue: money,
    minOrderAmount: optionalMoney,
    maxDiscount: optionalMoney,
    usageLimit: optionalCount,
    perCustomerLimit: optionalCount,
    startDate: z.string().min(1, "Required"),
    endDate: z.string().min(1, "Required"),
    isActive: z.boolean(),
  })
  .refine((v) => Number(v.discountValue) > 0, { path: ["discountValue"], message: "Must be greater than 0" })
  .refine((v) => v.discountType !== "PERCENTAGE" || Number(v.discountValue) <= 100, { path: ["discountValue"], message: "Percentage cannot exceed 100" })
  .refine((v) => !v.startDate || !v.endDate || new Date(v.endDate) > new Date(v.startDate), { path: ["endDate"], message: "End must be after start" });
export type CouponValues = z.infer<typeof couponSchema>;

export const couponPreviewSchema = z.object({
  code: z.string().trim().min(3).max(30),
  subtotal: money,
});
export type CouponPreviewValues = z.infer<typeof couponPreviewSchema>;
