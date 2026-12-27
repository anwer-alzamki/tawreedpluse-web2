import { z } from "zod";
import { AMOUNT_PATTERN } from "@/lib/currency";

/** Mirrors backend `DELIVERY_PHONE_RULE` in `delivery.dto.ts`. */
export const DELIVERY_PHONE_PATTERN = /^\+?[0-9]{8,15}$/;

export interface DeliveryValidationMessages {
  required: string;
  nameMin: string;
  addressMin: string;
  invalidFee: string;
  invalidPhone: string;
  invalidLat: string;
  invalidLng: string;
  coordinatesPair: string;
  invalidSortOrder: string;
}

export const DEFAULT_DELIVERY_MESSAGES: DeliveryValidationMessages = {
  required: "This field is required",
  nameMin: "Must be at least 2 characters",
  addressMin: "Enter at least 3 characters",
  invalidFee: "Enter a valid non-negative YER amount (e.g. 1000 or 1500.00)",
  invalidPhone: "Phone must be 8–15 digits with an optional leading +",
  invalidLat: "Latitude must be between -90 and 90",
  invalidLng: "Longitude must be between -180 and 180",
  coordinatesPair: "Both latitude and longitude must be provided together",
  invalidSortOrder: "Enter a whole number 0 or greater",
};

function isValidFeeAmount(value: string): boolean {
  const trimmed = value.trim();
  if (!AMOUNT_PATTERN.test(trimmed)) return false;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0;
}

function isValidCoordinate(value: string | undefined, min: number, max: number): boolean {
  const trimmed = (value ?? "").trim();
  if (trimmed === "") return true;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max;
}

export function createDeliverySettingsSchema(messages: Partial<DeliveryValidationMessages> = {}) {
  const m = { ...DEFAULT_DELIVERY_MESSAGES, ...messages };

  return z.object({
    fee: z
      .string()
      .trim()
      .min(1, m.required)
      .refine(isValidFeeAmount, m.invalidFee),
    isEnabled: z.boolean(),
    nameEn: z.string().trim().min(2, m.nameMin).max(120),
    nameAr: z.string().trim().min(2, m.nameMin).max(120),
    descriptionEn: z.string().max(500).optional(),
    descriptionAr: z.string().max(500).optional(),
  });
}

export function createPickupPointSchema(messages: Partial<DeliveryValidationMessages> = {}) {
  const m = { ...DEFAULT_DELIVERY_MESSAGES, ...messages };

  return z.object({
    nameAr: z.string().trim().min(2, m.nameMin).max(120),
    nameEn: z.string().trim().min(2, m.nameMin).max(120),
    descriptionAr: z.string().max(500).optional(),
    descriptionEn: z.string().max(500).optional(),
    city: z.string().trim().min(2, m.nameMin).max(80),
    area: z.string().trim().min(2, m.nameMin).max(100),
    fullAddress: z.string().trim().min(3, m.addressMin).max(300),
    contactPhone: z.string().trim().regex(DELIVERY_PHONE_PATTERN, m.invalidPhone),
    latitude: z
      .string()
      .trim()
      .optional()
      .refine((v) => isValidCoordinate(v, -90, 90), m.invalidLat),
    longitude: z
      .string()
      .trim()
      .optional()
      .refine((v) => isValidCoordinate(v, -180, 180), m.invalidLng),
    fee: z
      .string()
      .trim()
      .optional()
      .refine((v) => !v || isValidFeeAmount(v), m.invalidFee),
    isActive: z.boolean(),
    sortOrder: z.coerce
      .number({ invalid_type_error: m.invalidSortOrder })
      .int(m.invalidSortOrder)
      .min(0, m.invalidSortOrder)
      .max(100000, m.invalidSortOrder),
  })
  .superRefine((v, ctx) => {
    const hasLat = (v.latitude ?? "").trim() !== "";
    const hasLng = (v.longitude ?? "").trim() !== "";
    if (hasLat !== hasLng) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [hasLat ? "longitude" : "latitude"],
        message: m.coordinatesPair,
      });
    }
  });
}

export const deliverySettingsSchema = createDeliverySettingsSchema();
export type DeliverySettingsFormValues = z.infer<typeof deliverySettingsSchema>;

export const pickupPointSchema = createPickupPointSchema();
export type PickupPointFormValues = z.infer<typeof pickupPointSchema>;

