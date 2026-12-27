import { z } from "zod";

export const ADJUSTMENT_TYPES = ["ADDITION", "DEDUCTION", "ADJUSTMENT", "DAMAGED", "EXPIRED"] as const;

export const adjustmentSchema = z.object({
  productId: z.string().min(1, "Required"),
  variantId: z.string().optional(),
  type: z.enum(ADJUSTMENT_TYPES),
  quantity: z.coerce.number().int("Whole units only").min(0).max(1_000_000),
  reason: z.string().trim().min(3, "At least 3 characters").max(200),
  notes: z.string().trim().max(90).optional(),
});
export type AdjustmentValues = z.infer<typeof adjustmentSchema>;

/** Signed change of on-hand stock produced by an adjustment. */
export function adjustmentDelta(type: AdjustmentValues["type"], quantity: number, onHand: number) {
  if (type === "ADDITION") return quantity;
  if (type === "ADJUSTMENT") return quantity - onHand;
  return -quantity;
}
