import { ApiError } from "@/lib/api-client";
import type {
  DeliveryMethod,
  DeliverySettings,
  PickupPoint,
} from "@/types/models";
import type {
  DeliverySettingsFormValues,
  PickupPointFormValues,
} from "@/schemas/delivery.schema";
import type {
  CreatePickupPointInput,
  UpdateDeliverySettingsInput,
} from "@/services/delivery.service";

export const DELIVERY_METHOD_ORDER: readonly DeliveryMethod[] = [
  "HOME_DELIVERY",
  "PICKUP_POINT",
  "CUSTOM_LOCATION",
];

export function nullableText(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed === "" ? null : trimmed;
}

export function sortDeliverySettings(
  rows: DeliverySettings[] | undefined,
): DeliverySettings[] {
  if (!rows?.length) return [];
  const rank = (method: DeliveryMethod) => {
    const idx = DELIVERY_METHOD_ORDER.indexOf(method);
    return idx === -1 ? DELIVERY_METHOD_ORDER.length : idx;
  };
  return [...rows].sort(
    (a, b) => rank(a.method) - rank(b.method) || a.sortOrder - b.sortOrder,
  );
}

export interface PickupPointFeeInfo {
  usesIndividualFee: boolean;
  feeAmount: string;
  currency: "YER";
}

export function getPickupPointFeeInfo(
  point: Pick<PickupPoint, "fee" | "effectiveFee">,
  defaultPickupFee?: string | null,
): PickupPointFeeInfo {
  const usesIndividualFee =
    point.fee !== null && point.fee !== undefined && String(point.fee).trim() !== "";
  const feeAmount = usesIndividualFee
    ? String(point.fee)
    : String(point.effectiveFee ?? defaultPickupFee ?? "0.00");

  return {
    usesIndividualFee,
    feeAmount,
    currency: "YER",
  };
}

export function extractDistinctCities(
  points: Pick<PickupPoint, "city">[],
  selectedCity?: string,
): string[] {
  const set = new Set<string>();
  for (const point of points) {
    const city = point.city?.trim();
    if (city) set.add(city);
  }
  const selected = selectedCity?.trim();
  if (selected) set.add(selected);
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function buildDeliverySettingsPayload(
  values: DeliverySettingsFormValues,
): UpdateDeliverySettingsInput {
  return {
    fee: values.fee.trim(),
    isEnabled: values.isEnabled,
    nameEn: values.nameEn.trim(),
    nameAr: values.nameAr.trim(),
    descriptionEn: nullableText(values.descriptionEn),
    descriptionAr: nullableText(values.descriptionAr),
  };
}

export function buildPickupPointPayload(
  values: PickupPointFormValues,
): CreatePickupPointInput {
  const feeStr = (values.fee ?? "").trim();
  const latStr = (values.latitude ?? "").trim();
  const lngStr = (values.longitude ?? "").trim();

  return {
    nameAr: values.nameAr.trim(),
    nameEn: values.nameEn.trim(),
    descriptionAr: nullableText(values.descriptionAr),
    descriptionEn: nullableText(values.descriptionEn),
    city: values.city.trim(),
    area: values.area.trim(),
    fullAddress: values.fullAddress.trim(),
    contactPhone: values.contactPhone.trim(),
    latitude: latStr === "" ? null : Number(latStr),
    longitude: lngStr === "" ? null : Number(lngStr),
    fee: feeStr === "" ? null : feeStr,
    isActive: values.isActive,
    sortOrder: Number(values.sortOrder),
  };
}

export interface ExtractedApiErrors {
  formMessage?: string;
  fieldErrors: Record<string, string>;
}

export function extractApiFieldErrors(err: unknown): ExtractedApiErrors {
  if (!err) return { fieldErrors: {} };

  const fieldErrors: Record<string, string> = {};
  const details =
    err instanceof ApiError
      ? err.errors
      : typeof err === "object" && err !== null && "errors" in err
        ? (err as { errors?: unknown }).errors
        : undefined;

  const extraMessages: string[] = [];

  if (Array.isArray(details)) {
    for (const item of details) {
      if (typeof item === "string" && item.trim()) {
        extraMessages.push(item.trim());
      } else if (item && typeof item === "object") {
        const rec = item as { field?: unknown; messages?: unknown; message?: unknown };
        const field = typeof rec.field === "string" ? rec.field : undefined;
        const msgList = Array.isArray(rec.messages)
          ? rec.messages.filter((m): m is string => typeof m === "string" && m.trim() !== "")
          : typeof rec.message === "string" && rec.message.trim()
            ? [rec.message.trim()]
            : [];
        if (field && msgList.length > 0) {
          fieldErrors[field] = msgList.join(", ");
        } else {
          extraMessages.push(...msgList);
        }
      }
    }
  }

  const baseMessage =
    err instanceof ApiError
      ? err.message
      : err instanceof Error
        ? err.message
        : undefined;

  const formMessage =
    extraMessages.length > 0
      ? extraMessages.join(" · ")
      : baseMessage;

  return { formMessage, fieldErrors };
}

