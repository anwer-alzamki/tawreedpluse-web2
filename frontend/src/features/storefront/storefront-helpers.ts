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

export interface CountryCallingOption {
  code: string;
  labelAr: string;
  labelEn: string;
}

export const COUNTRY_CALLING_CODES: CountryCallingOption[] = [
  { code: "967", labelAr: "اليمن (+967)", labelEn: "Yemen (+967)" },
  { code: "966", labelAr: "السعودية (+966)", labelEn: "Saudi Arabia (+966)" },
  { code: "971", labelAr: "الإمارات (+971)", labelEn: "UAE (+971)" },
  { code: "968", labelAr: "عُمان (+968)", labelEn: "Oman (+968)" },
  { code: "965", labelAr: "الكويت (+965)", labelEn: "Kuwait (+965)" },
  { code: "974", labelAr: "قطر (+974)", labelEn: "Qatar (+974)" },
  { code: "973", labelAr: "البحرين (+973)", labelEn: "Bahrain (+973)" },
  { code: "20", labelAr: "مصر (+20)", labelEn: "Egypt (+20)" },
  { code: "962", labelAr: "الأردن (+962)", labelEn: "Jordan (+962)" },
];

function normalizeArabicDigits(raw: string): string {
  return raw
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export function formatInternationalPhoneInput(countryCode: string, rawInput: string): string {
  const ascii = normalizeArabicDigits(rawInput).trim().replace(/[\s\-().]/g, "");
  if (!ascii) return "";
  if (ascii.startsWith("+")) {
    return `+${ascii.slice(1).replace(/\D/g, "")}`;
  }
  if (ascii.startsWith("00")) {
    return `+${ascii.slice(2).replace(/\D/g, "")}`;
  }
  const cleanCountry = countryCode.replace(/\D/g, "") || "967";
  let digits = ascii.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith(cleanCountry) && digits.length >= cleanCountry.length + 7) {
    return `+${digits}`;
  }
  digits = digits.replace(/^0+/, "");
  if (!digits) return "";
  return `+${cleanCountry}${digits}`;
}
