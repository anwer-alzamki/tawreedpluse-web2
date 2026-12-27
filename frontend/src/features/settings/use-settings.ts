"use client";

import { useQuery } from "@tanstack/react-query";
import { useT } from "@/lib/i18n";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { settingsService } from "@/services/content.service";
import type { AppSetting } from "@/types/models";

export type SettingKey = "STORE" | "CONTACT_INFO" | "SOCIAL_LINKS" | "TERMS" | "PRIVACY_POLICY" | "APP_CONFIG";

export interface StoreSettingsValue {
  storeNameEn: string;
  storeNameAr: string;
  /** Always "YER" (fixed by the API); exchange rates are under Settings → Currency. */
  currency: string;
  taxRatePercent: number;
  vatNumber: string | null;
  commercialRegistration: string | null;
  defaultShippingFee: string;
  freeShippingThreshold: string | null;
  maxQuantityPerItem: number;
  addressEn: string | null;
  addressAr: string | null;
  logoUrl: string | null;
  /** false until an admin confirms the shipping/VAT values are right for SHELY in YER. */
  yerAmountsConfirmed?: boolean;
}

export interface ContactInfoValue {
  email?: string;
  phone?: string;
  whatsapp?: string;
  workingHoursEn?: string;
  workingHoursAr?: string;
  addressEn?: string;
  addressAr?: string;
}

export interface SocialLinksValue {
  instagram?: string;
  tiktok?: string;
  snapchat?: string;
  x?: string;
  facebook?: string;
  youtube?: string;
}

export interface LegalPageValue {
  contentEn?: string;
  contentAr?: string;
}

export interface AppConfigValue {
  minVersionAndroid?: string;
  minVersionIos?: string;
  maintenanceMode?: boolean;
  maintenanceMessageEn?: string;
  maintenanceMessageAr?: string;
}

/** All settings rows: GET /admin/settings (requires settings:view). */
export function useSettings(enabled = true) {
  return useQuery({ queryKey: ["settings"], queryFn: settingsService.list, enabled });
}

export function findSetting(rows: AppSetting[] | undefined, key: SettingKey): AppSetting | undefined {
  return rows?.find((r) => r.key === key);
}

/** Value of a setting as a plain object (missing / non-object values become {}). */
export function settingObject<T extends object>(rows: AppSetting[] | undefined, key: SettingKey): Partial<T> {
  const v = findSetting(rows, key)?.value;
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Partial<T>) : {};
}

export function useSaveSetting(key: SettingKey, onSuccess?: () => void) {
  const { t } = useT();
  return useApiMutation((value: Record<string, unknown>) => settingsService.update(key, value), {
    success: t("settings.saved"),
    invalidate: [["settings"]],
    onSuccess: () => onSuccess?.(),
  });
}

/** "" → null, trimmed strings otherwise. */
export function nullable(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  return s === "" ? null : s;
}
