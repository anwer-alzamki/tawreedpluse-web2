import type { StorefrontLang } from "./storefront-i18n";

export function formatYer(amount: string | number | null | undefined, lang: StorefrontLang): string {
  const num = typeof amount === "number" ? amount : Number(amount ?? 0);
  const safe = Number.isFinite(num) ? num : 0;
  const formatted = new Intl.NumberFormat(lang === "ar" ? "ar-YE" : "en-US", {
    maximumFractionDigits: 2,
  }).format(safe);
  return lang === "ar" ? `${formatted} ر.ي` : `${formatted} YER`;
}

export function clampOrderQuantity(raw: number | string, maxAvailable: number): number {
  const parsed = typeof raw === "number" ? raw : Number.parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(parsed) || Number.isNaN(parsed)) return 1;
  const whole = Math.trunc(parsed);
  if (whole < 1) return 1;
  if (maxAvailable > 0 && whole > maxAvailable) return maxAvailable;
  return whole;
}

export function isValidProductImageUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  return trimmed.startsWith("https://") || trimmed.startsWith("http://") || trimmed.startsWith("/");
}
