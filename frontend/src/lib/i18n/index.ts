"use client";

import { useCallback } from "react";
import { usePreferences, type Locale } from "@/store/preferences-store";
import ar from "./ar";
import en from "./en";
import type { Dictionary } from "./types";

const dictionaries: Record<Locale, Dictionary> = { en, ar };

function lookup(dict: Dictionary, key: string): string | undefined {
  let node: unknown = dict;
  for (const part of key.split(".")) {
    if (node && typeof node === "object" && part in (node as Record<string, unknown>)) {
      node = (node as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return typeof node === "string" ? node : undefined;
}

export type TranslateFn = (key: string, vars?: Record<string, string | number>) => string;

export function translate(locale: Locale, key: string, vars?: Record<string, string | number>): string {
  let text = lookup(dictionaries[locale], key) ?? lookup(dictionaries.en, key) ?? key.split(".").pop() ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) text = text.replace(new RegExp(`\\{${k}\\}`, "g"), String(v));
  }
  return text;
}

export function useT() {
  const locale = usePreferences((s) => s.locale);
  const t: TranslateFn = useCallback((key, vars) => translate(locale, key, vars), [locale]);
  return {
    t,
    locale,
    dir: (locale === "ar" ? "rtl" : "ltr") as "rtl" | "ltr",
    isRtl: locale === "ar",
    /** Pick the localized variant of a bilingual pair: pick(item, "name") → nameAr / nameEn */
    pick: <T extends object>(item: T | null | undefined, base: string): string => {
      if (!item) return "";
      const rec = item as Record<string, unknown>;
      const primary = rec[`${base}${locale === "ar" ? "Ar" : "En"}`];
      const fallback = rec[`${base}${locale === "ar" ? "En" : "Ar"}`];
      return (typeof primary === "string" && primary) || (typeof fallback === "string" && fallback) || "";
    },
  };
}
