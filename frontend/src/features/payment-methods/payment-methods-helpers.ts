import { ApiError } from "@/lib/api-client";
import type { PaymentMethodInput } from "@/services/payment-methods.service";
import type { PaymentMethodFormValues } from "@/schemas/payment-methods.schema";
import type {
  DynamicPaymentMethod,
  Order,
  Payment,
  PaymentFeeType,
  PaymentMethodSnapshot,
} from "@/types/models";

function cleanOptional(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

export function parseCitiesInput(raw: string | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,،\n]+/)) {
    const cleaned = part.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

export function formatMoneyInput(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "0.00";
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return trimmed;
  return num.toFixed(2);
}

export function buildPaymentMethodPayload(values: PaymentMethodFormValues): PaymentMethodInput {
  const feeType = values.feeType;
  const feeValue = feeType === "NONE" ? "0.00" : formatMoneyInput(values.feeValue);
  const minRaw = (values.minOrderAmount ?? "").trim();
  const maxRaw = (values.maxOrderAmount ?? "").trim();

  return {
    code: cleanOptional(values.code),
    type: values.type,
    nameAr: values.nameAr.trim(),
    nameEn: values.nameEn.trim(),
    providerNameAr: cleanOptional(values.providerNameAr),
    providerNameEn: cleanOptional(values.providerNameEn),
    descriptionAr: cleanOptional(values.descriptionAr),
    descriptionEn: cleanOptional(values.descriptionEn),
    instructionsAr: cleanOptional(values.instructionsAr),
    instructionsEn: cleanOptional(values.instructionsEn),
    logoUrl: cleanOptional(values.logoUrl),
    beneficiaryName: cleanOptional(values.beneficiaryName),
    accountNumber: cleanOptional(values.accountNumber),
    iban: cleanOptional(values.iban),
    walletNumber: cleanOptional(values.walletNumber),
    phoneNumber: cleanOptional(values.phoneNumber),
    transferDetailsAr: cleanOptional(values.transferDetailsAr),
    transferDetailsEn: cleanOptional(values.transferDetailsEn),
    feeType,
    feeValue,
    availableCities: parseCitiesInput(values.availableCitiesText),
    allowedDeliveryMethods: values.allowedDeliveryMethods ?? [],
    minOrderAmount: minRaw ? formatMoneyInput(minRaw) : null,
    maxOrderAmount: maxRaw ? formatMoneyInput(maxRaw) : null,
    requiresTransferProof: Boolean(values.requiresTransferProof),
    autoMarkPaidOnDelivery: Boolean(values.autoMarkPaidOnDelivery),
    isActive: Boolean(values.isActive),
    sortOrder: Number.isFinite(Number(values.sortOrder)) ? Number(values.sortOrder) : 0,
  };
}

export function extractPaymentApiErrors(err: unknown): {
  formMessage: string | null;
  fieldErrors: Record<string, string>;
} {
  const fieldErrors: Record<string, string> = {};
  if (!(err instanceof ApiError)) {
    return { formMessage: err instanceof Error ? err.message : null, fieldErrors };
  }
  if (Array.isArray(err.errors)) {
    for (const item of err.errors) {
      if (item && typeof item === "object" && "field" in item) {
        const entry = item as { field?: unknown; messages?: unknown; message?: unknown };
        if (typeof entry.field !== "string") continue;
        const msg = Array.isArray(entry.messages)
          ? String(entry.messages[0] ?? "")
          : typeof entry.message === "string"
            ? entry.message
            : "";
        if (msg) fieldErrors[entry.field] = msg;
      }
    }
  }
  return { formMessage: err.message || null, fieldErrors };
}

export function formatFeeSummary(
  feeType: PaymentFeeType,
  feeValue: string | number | null | undefined,
  freeLabel: string,
): string {
  const val = Number(feeValue ?? 0);
  if (feeType === "NONE" || !Number.isFinite(val) || val <= 0) return freeLabel;
  if (feeType === "PERCENTAGE") return `${val.toFixed(2).replace(/\.00$/, "")}%`;
  return `${val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} YER`;
}

export function primaryMethodAccount(
  m: Pick<DynamicPaymentMethod | PaymentMethodSnapshot, "walletNumber" | "accountNumber" | "iban" | "phoneNumber" | "accountIdentifier">,
): string | null {
  return m.accountIdentifier || m.walletNumber || m.accountNumber || m.iban || m.phoneNumber || null;
}

/**
 * Resolves the human-readable payment method name for an Order or Payment transaction.
 * Always prioritizes the immutable `paymentMethodSnapshot`, falling back to legacy enum translation
 * only for historical rows created before dynamic payment methods were introduced.
 */
export function resolveSnapshotLabel(
  snapshot: PaymentMethodSnapshot | null | undefined,
  legacyMethod: string | null | undefined,
  locale: "en" | "ar",
  t: (key: string) => string,
): string {
  if (snapshot) {
    const localized = locale === "ar" ? snapshot.nameAr || snapshot.nameEn : snapshot.nameEn || snapshot.nameAr;
    if (localized?.trim()) return localized.trim();
  }
  if (legacyMethod) {
    const key = `paymentMethod.${legacyMethod}`;
    const translated = t(key);
    return translated === key ? legacyMethod : translated;
  }
  return "—";
}

export function resolveOrderPaymentLabel(
  order: Pick<Order, "paymentMethod" | "paymentMethodSnapshot">,
  locale: "en" | "ar",
  t: (key: string) => string,
): string {
  return resolveSnapshotLabel(order.paymentMethodSnapshot, order.paymentMethod, locale, t);
}

export function resolvePaymentTransactionLabel(
  payment: Pick<Payment, "method" | "paymentMethodSnapshot">,
  locale: "en" | "ar",
  t: (key: string) => string,
): string {
  return resolveSnapshotLabel(payment.paymentMethodSnapshot, payment.method, locale, t);
}

export function extractDistinctMethodCities(methods: DynamicPaymentMethod[], activeCity?: string): string[] {
  const seen = new Map<string, string>();
  for (const m of methods) {
    for (const city of m.availableCities ?? []) {
      const trimmed = city.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) seen.set(key, trimmed);
    }
  }
  if (activeCity?.trim()) {
    const key = activeCity.trim().toLowerCase();
    if (!seen.has(key)) seen.set(key, activeCity.trim());
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
}
