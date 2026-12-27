"use client";

import { formatDistanceToNow } from "date-fns";
import { ar as arLocale, enUS } from "date-fns/locale";
import { useMemo } from "react";
import { usePreferences, type Locale } from "@/store/preferences-store";
import { toNumber } from "./utils";
import { BASE_CURRENCY } from "./currency";

const intlLocale = (l: Locale) => (l === "ar" ? "ar-SA-u-nu-latn" : "en-US");

export function formatMoney(value: string | number | null | undefined, locale: Locale = "en", currency = BASE_CURRENCY) {
  const n = toNumber(value);
  return new Intl.NumberFormat(intlLocale(locale), {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
}

export function formatCompactMoney(value: string | number | null | undefined, locale: Locale = "en", currency = BASE_CURRENCY) {
  const n = toNumber(value);
  return new Intl.NumberFormat(intlLocale(locale), {
    style: "currency",
    currency,
    notation: Math.abs(n) >= 10_000 ? "compact" : "standard",
    maximumFractionDigits: Math.abs(n) >= 10_000 ? 1 : 0,
  }).format(n);
}

export function useFormat() {
  const locale = usePreferences((s) => s.locale);
  return useMemo(() => {
    const loc = intlLocale(locale);
    const dateFmt = new Intl.DateTimeFormat(loc, { year: "numeric", month: "short", day: "numeric" });
    const dateTimeFmt = new Intl.DateTimeFormat(loc, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    const numberFmt = new Intl.NumberFormat(loc);
    const toDate = (v: string | number | Date) => (v instanceof Date ? v : new Date(v));
    return {
      locale,
      money: (v: string | number | null | undefined, currency = BASE_CURRENCY) => formatMoney(v, locale, currency),
      compactMoney: (v: string | number | null | undefined, currency = BASE_CURRENCY) => formatCompactMoney(v, locale, currency),
      number: (v: string | number | null | undefined) => numberFmt.format(toNumber(v)),
      compact: (v: string | number | null | undefined) =>
        new Intl.NumberFormat(loc, { notation: "compact", maximumFractionDigits: 1 }).format(toNumber(v)),
      percent: (v: string | number | null | undefined, digits = 1) =>
        `${new Intl.NumberFormat(loc, { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(toNumber(v))}%`,
      date: (v?: string | null) => (v ? dateFmt.format(toDate(v)) : "—"),
      dateTime: (v?: string | null) => (v ? dateTimeFmt.format(toDate(v)) : "—"),
      relative: (v?: string | null) =>
        v ? formatDistanceToNow(toDate(v), { addSuffix: true, locale: locale === "ar" ? arLocale : enUS }) : "—",
      shortDate: (v: string | Date, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(loc, opts).format(toDate(v)),
    };
  }, [locale]);
}

/** yyyy-mm-dd for <input type="date"> */
export function toDateInput(v?: string | Date | null) {
  if (!v) return "";
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** yyyy-mm-ddThh:mm for <input type="datetime-local"> */
export function toDateTimeInput(v?: string | Date | null) {
  if (!v) return "";
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${toDateInput(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromDateInput(v?: string | null): string | undefined {
  if (!v) return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}
