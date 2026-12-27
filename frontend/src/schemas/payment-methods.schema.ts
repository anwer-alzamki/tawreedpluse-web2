import { z } from "zod";
import { isAmount } from "@/lib/currency";
import type { DeliveryMethod, PaymentFeeType, PaymentMethodType } from "@/types/models";

export const PAYMENT_METHOD_TYPES: readonly PaymentMethodType[] = [
  "BANK_TRANSFER",
  "ELECTRONIC_WALLET",
  "MONEY_TRANSFER",
  "CASH",
  "CARD",
  "CUSTOM",
] as const;

export const PAYMENT_FEE_TYPES: readonly PaymentFeeType[] = ["NONE", "FIXED", "PERCENTAGE"] as const;

export const PAYMENT_DELIVERY_METHODS: readonly DeliveryMethod[] = [
  "HOME_DELIVERY",
  "PICKUP_POINT",
  "CUSTOM_LOCATION",
] as const;

const CODE_RULE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/i;
const PHONE_RULE = /^\+?[0-9 ()-]{7,20}$/;
const SAFE_LOGO_URL_RULE = /^(\/(?!\/)|https?:\/\/)/i;

export interface PaymentMethodValidationMessages {
  required: string;
  nameMin: string;
  invalidCode: string;
  invalidLogoUrl?: string;
  invalidPhone: string;
  invalidFee: string;
  invalidPercentage: string;
  invalidAmount: string;
  maxBelowMin: string;
  invalidSortOrder: string;
}

export function createPaymentMethodSchema(m: PaymentMethodValidationMessages) {
  return z
    .object({
      code: z
        .string()
        .trim()
        .max(64)
        .refine((v) => !v || (v.length >= 2 && CODE_RULE.test(v)), m.invalidCode)
        .optional()
        .default(""),
      type: z.enum(["BANK_TRANSFER", "ELECTRONIC_WALLET", "MONEY_TRANSFER", "CASH", "CARD", "CUSTOM"]),
      nameAr: z.string().trim().min(1, m.required).min(2, m.nameMin).max(120),
      nameEn: z.string().trim().min(1, m.required).min(2, m.nameMin).max(120),
      providerNameAr: z.string().trim().max(140).optional().default(""),
      providerNameEn: z.string().trim().max(140).optional().default(""),
      descriptionAr: z.string().trim().max(400).optional().default(""),
      descriptionEn: z.string().trim().max(400).optional().default(""),
      instructionsAr: z.string().trim().max(2000).optional().default(""),
      instructionsEn: z.string().trim().max(2000).optional().default(""),
      logoUrl: z
        .string()
        .trim()
        .max(1000)
        .refine((v) => !v || SAFE_LOGO_URL_RULE.test(v), m.invalidLogoUrl ?? "Enter a valid image URL")
        .nullable()
        .optional(),
      beneficiaryName: z.string().trim().max(140).optional().default(""),
      accountNumber: z.string().trim().max(80).optional().default(""),
      iban: z.string().trim().max(64).optional().default(""),
      walletNumber: z.string().trim().max(80).optional().default(""),
      phoneNumber: z
        .string()
        .trim()
        .refine((v) => !v || PHONE_RULE.test(v), m.invalidPhone)
        .optional()
        .default(""),
      transferDetailsAr: z.string().trim().max(1000).optional().default(""),
      transferDetailsEn: z.string().trim().max(1000).optional().default(""),
      feeType: z.enum(["NONE", "FIXED", "PERCENTAGE"]),
      feeValue: z.string().trim().optional().default("0.00"),
      availableCitiesText: z.string().optional().default(""),
      allowedDeliveryMethods: z.array(z.enum(["HOME_DELIVERY", "PICKUP_POINT", "CUSTOM_LOCATION"])).default([]),
      minOrderAmount: z
        .string()
        .trim()
        .refine((v) => !v || isAmount(v), m.invalidAmount)
        .optional()
        .default(""),
      maxOrderAmount: z
        .string()
        .trim()
        .refine((v) => !v || isAmount(v), m.invalidAmount)
        .optional()
        .default(""),
      requiresTransferProof: z.boolean().default(false),
      autoMarkPaidOnDelivery: z.boolean().default(false),
      isActive: z.boolean().default(true),
      sortOrder: z.coerce
        .number({ invalid_type_error: m.invalidSortOrder })
        .int(m.invalidSortOrder)
        .min(0, m.invalidSortOrder)
        .max(100_000, m.invalidSortOrder),
    })
    .superRefine((v, ctx) => {
      if (v.feeType !== "NONE") {
        const raw = (v.feeValue ?? "").trim();
        if (!raw || !isAmount(raw)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["feeValue"], message: m.invalidFee });
        } else if (v.feeType === "PERCENTAGE" && Number(raw) > 100) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["feeValue"], message: m.invalidPercentage });
        }
      }
      if (v.minOrderAmount && v.maxOrderAmount && isAmount(v.minOrderAmount) && isAmount(v.maxOrderAmount)) {
        if (Number(v.minOrderAmount) > Number(v.maxOrderAmount)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["maxOrderAmount"], message: m.maxBelowMin });
        }
      }
    });
}

export type PaymentMethodFormValues = z.input<ReturnType<typeof createPaymentMethodSchema>>;
