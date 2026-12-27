"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Coins, Contact, KeyRound, Palette, Share2, Store, Truck, UserRound } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { usePermission } from "@/hooks/use-permission";
import type { AppSetting } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge, Card } from "@/components/ui/primitives";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/menus";
import { FormField, FormGrid, FormSection, SwitchField } from "@/components/shared/form";
import { ImageUploader } from "@/components/shared/image-uploader";
import { PageHeader } from "@/components/shared/page-header";
import { CardSkeleton, ErrorState } from "@/components/shared/states";
import { PreferencesCard } from "@/features/profile/preferences-card";
import { ChangePasswordForm } from "@/features/profile/profile-view";
import { BASE_CURRENCY } from "@/lib/currency";
import { Callout, CurrencyBadge } from "@/features/currency/currency-ui";
import { CurrencySettings } from "./currency-settings";
import {
  findSetting,
  nullable,
  settingObject,
  useSaveSetting,
  useSettings,
  type ContactInfoValue,
  type SettingKey,
  type SocialLinksValue,
  type StoreSettingsValue,
} from "./use-settings";

const MONEY = /^\d{1,10}(\.\d{1,2})?$/;

function SaveBar({ editable, pending, dirty, rows, settingKey }: { editable: boolean; pending: boolean; dirty: boolean; rows: AppSetting[]; settingKey: SettingKey }) {
  const { t } = useT();
  const f = useFormat();
  const updated = findSetting(rows, settingKey)?.updatedAt;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
      <p className="text-xs text-muted-foreground">{updated ? t("content.lastUpdated", { date: f.dateTime(updated) }) : ""}</p>
      {editable && (
        <Button type="submit" loading={pending} disabled={!dirty}>
          {t("common.save")}
        </Button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Store
function StoreForm({ rows, editable }: { rows: AppSetting[]; editable: boolean }) {
  const { t } = useT();
  const store = settingObject<StoreSettingsValue>(rows, "STORE");
  const schema = useMemo(
    () =>
      z.object({
        storeNameEn: z.string().trim().min(2, t("errors.tooShort")).max(120),
        storeNameAr: z.string().trim().min(2, t("errors.tooShort")).max(120),
        logoUrl: z.string().nullable(),
        vatNumber: z.string().trim().max(40),
        commercialRegistration: z.string().trim().max(40),
        addressEn: z.string().trim().max(300),
        addressAr: z.string().trim().max(300),
      }),
    [t],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({ resolver: zodResolver(schema) });
  useEffect(() => {
    form.reset({
      storeNameEn: store.storeNameEn ?? "",
      storeNameAr: store.storeNameAr ?? "",
      logoUrl: store.logoUrl ?? null,
      vatNumber: store.vatNumber ?? "",
      commercialRegistration: store.commercialRegistration ?? "",
      addressEn: store.addressEn ?? "",
      addressAr: store.addressAr ?? "",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);
  const save = useSaveSetting("STORE");
  const e = form.formState.errors;

  return (
    <FormSection title={t("settings.store")} description={t("settings.storeHint")}>
      <form
        onSubmit={form.handleSubmit((v) =>
          save.mutate({
            ...store,
            storeNameEn: v.storeNameEn,
            storeNameAr: v.storeNameAr,
            logoUrl: v.logoUrl || null,
            vatNumber: nullable(v.vatNumber),
            commercialRegistration: nullable(v.commercialRegistration),
            addressEn: nullable(v.addressEn),
            addressAr: nullable(v.addressAr),
          }),
        )}
        className="space-y-4"
        noValidate
      >
        <fieldset disabled={!editable} className="space-y-4">
          <div className="grid gap-5 sm:grid-cols-[150px_1fr]">
            <FormField label={t("settings.logo")}>
              <Controller
                control={form.control}
                name="logoUrl"
                render={({ field }) => <ImageUploader value={field.value} onChange={editable ? field.onChange : () => undefined} folder="store" label={t("settings.logo")} />}
              />
            </FormField>
            <div className="space-y-4">
              <FormGrid>
                <FormField label={t("content.storeNameEn")} htmlFor="st-nEn" error={e.storeNameEn} required>
                  <Input id="st-nEn" {...form.register("storeNameEn")} aria-invalid={!!e.storeNameEn} />
                </FormField>
                <FormField label={t("content.storeNameAr")} htmlFor="st-nAr" error={e.storeNameAr} required>
                  <Input id="st-nAr" dir="rtl" {...form.register("storeNameAr")} aria-invalid={!!e.storeNameAr} />
                </FormField>
              </FormGrid>
              <FormGrid cols={3}>
                {/* The store currency is fixed (YER); the SAR exchange rate lives in the Currency tab. */}
                <FormField label={t("settings.currency")} hint={t("currency.baseCurrencyFixed")}>
                  <p className="flex h-10 items-center gap-2 rounded-btn border border-border bg-muted/50 px-3 text-sm">
                    <CurrencyBadge currency={BASE_CURRENCY} /> {t("currency.name.YER")}
                  </p>
                </FormField>
                <FormField label={t("settings.vatNumber")} htmlFor="st-vat" error={e.vatNumber}>
                  <Input id="st-vat" dir="ltr" {...form.register("vatNumber")} />
                </FormField>
                <FormField label={t("settings.commercialRegistration")} htmlFor="st-cr" error={e.commercialRegistration}>
                  <Input id="st-cr" dir="ltr" {...form.register("commercialRegistration")} />
                </FormField>
              </FormGrid>
            </div>
          </div>
          <FormGrid>
            <FormField label={t("settings.addressEn")} htmlFor="st-aEn" error={e.addressEn}>
              <Input id="st-aEn" {...form.register("addressEn")} />
            </FormField>
            <FormField label={t("settings.addressAr")} htmlFor="st-aAr" error={e.addressAr}>
              <Input id="st-aAr" dir="rtl" {...form.register("addressAr")} />
            </FormField>
          </FormGrid>
        </fieldset>
        <SaveBar editable={editable} pending={save.isPending} dirty={form.formState.isDirty} rows={rows} settingKey="STORE" />
      </form>
    </FormSection>
  );
}

// ---------------------------------------------------------------- Shipping & VAT
function ShippingForm({ rows, editable }: { rows: AppSetting[]; editable: boolean }) {
  const { t } = useT();
  const store = settingObject<StoreSettingsValue>(rows, "STORE");
  const schema = useMemo(
    () =>
      z.object({
        defaultShippingFee: z.string().trim().regex(MONEY, t("errors.invalidNumber")),
        freeShippingThreshold: z.string().trim().regex(MONEY, t("errors.invalidNumber")).or(z.literal("")),
        taxRatePercent: z
          .string()
          .trim()
          .refine((v) => v !== "" && Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 100, t("settings.invalidPercent")),
        maxQuantityPerItem: z
          .string()
          .trim()
          .refine((v) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 1000, t("settings.invalidInteger")),
        yerAmountsConfirmed: z.boolean(),
      }),
    [t],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({ resolver: zodResolver(schema) });
  useEffect(() => {
    form.reset({
      defaultShippingFee: store.defaultShippingFee ?? "0.00",
      freeShippingThreshold: store.freeShippingThreshold ?? "",
      taxRatePercent: String(store.taxRatePercent ?? 15),
      maxQuantityPerItem: String(store.maxQuantityPerItem ?? 20),
      yerAmountsConfirmed: store.yerAmountsConfirmed === true,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);
  const save = useSaveSetting("STORE");
  const e = form.formState.errors;

  return (
    <FormSection title={t("settings.shipping")} description={t("settings.shippingHint")}>
      <form
        onSubmit={form.handleSubmit((v) =>
          save.mutate({
            ...store,
            // Amounts are sent as entered (validated 2-dp strings); the API normalises them.
            defaultShippingFee: v.defaultShippingFee,
            freeShippingThreshold: v.freeShippingThreshold || null,
            taxRatePercent: Number(v.taxRatePercent),
            maxQuantityPerItem: Number(v.maxQuantityPerItem),
            yerAmountsConfirmed: v.yerAmountsConfirmed,
          }),
        )}
        className="space-y-4"
        noValidate
      >
        {store.yerAmountsConfirmed !== true && (
          <Callout title={t("settings.confirmTitle")}>
            <p>{t("settings.confirmBody")}</p>
            <p className="mt-1 font-medium text-foreground" dir="auto">
              {t("settings.confirmCurrent", {
                fee: `${store.defaultShippingFee ?? "0.00"} ${BASE_CURRENCY}`,
                threshold: store.freeShippingThreshold ? `${store.freeShippingThreshold} ${BASE_CURRENCY}` : t("settings.noFreeShipping"),
                vat: String(store.taxRatePercent ?? 15),
              })}
            </p>
          </Callout>
        )}
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <CurrencyBadge currency={BASE_CURRENCY} /> {t("settings.amountsInYer")}
          <Badge variant={store.yerAmountsConfirmed === true ? "success" : "warning"}>
            {store.yerAmountsConfirmed === true ? t("settings.confirmedBadge") : t("settings.unconfirmedBadge")}
          </Badge>
        </p>
        <fieldset disabled={!editable} className="space-y-4">
          <FormGrid>
            <FormField label={`${t("settings.shippingFee")} (${BASE_CURRENCY})`} htmlFor="sh-fee" error={e.defaultShippingFee} required>
              <Input id="sh-fee" dir="ltr" inputMode="decimal" {...form.register("defaultShippingFee")} aria-invalid={!!e.defaultShippingFee} />
            </FormField>
            <FormField
              label={`${t("settings.freeShipping")} (${BASE_CURRENCY})`}
              htmlFor="sh-free"
              error={e.freeShippingThreshold}
              hint={t("settings.freeShippingHint")}
            >
              <Input id="sh-free" dir="ltr" inputMode="decimal" {...form.register("freeShippingThreshold")} aria-invalid={!!e.freeShippingThreshold} />
            </FormField>
            <FormField label={t("settings.taxRate")} htmlFor="sh-vat" error={e.taxRatePercent} hint={t("settings.vatHint")} required>
              <Input id="sh-vat" dir="ltr" inputMode="decimal" {...form.register("taxRatePercent")} aria-invalid={!!e.taxRatePercent} />
            </FormField>
            <FormField label={t("settings.maxQuantityPerItem")} htmlFor="sh-max" error={e.maxQuantityPerItem} required>
              <Input id="sh-max" dir="ltr" inputMode="numeric" {...form.register("maxQuantityPerItem")} aria-invalid={!!e.maxQuantityPerItem} />
            </FormField>
          </FormGrid>
          <SwitchField control={form.control} name="yerAmountsConfirmed" label={t("settings.confirmSwitch")} description={t("settings.confirmSwitchHint")} />
        </fieldset>
        <SaveBar editable={editable} pending={save.isPending} dirty={form.formState.isDirty} rows={rows} settingKey="STORE" />
      </form>
    </FormSection>
  );
}

// ---------------------------------------------------------------- Contact
function ContactForm({ rows, editable }: { rows: AppSetting[]; editable: boolean }) {
  const { t } = useT();
  const value = settingObject<ContactInfoValue>(rows, "CONTACT_INFO");
  const schema = useMemo(
    () =>
      z.object({
        email: z.string().trim().email(t("errors.invalidEmail")).or(z.literal("")),
        phone: z.string().trim().max(30),
        whatsapp: z.string().trim().max(30),
        workingHoursEn: z.string().trim().max(200),
        workingHoursAr: z.string().trim().max(200),
        addressEn: z.string().trim().max(300),
        addressAr: z.string().trim().max(300),
      }),
    [t],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({ resolver: zodResolver(schema) });
  useEffect(() => {
    form.reset({
      email: value.email ?? "",
      phone: value.phone ?? "",
      whatsapp: value.whatsapp ?? "",
      workingHoursEn: value.workingHoursEn ?? "",
      workingHoursAr: value.workingHoursAr ?? "",
      addressEn: value.addressEn ?? "",
      addressAr: value.addressAr ?? "",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);
  const save = useSaveSetting("CONTACT_INFO");
  const e = form.formState.errors;

  return (
    <FormSection title={t("settings.contact")} description={t("settings.contactHint")}>
      <form onSubmit={form.handleSubmit((v) => save.mutate({ ...value, ...v }))} className="space-y-4" noValidate>
        <fieldset disabled={!editable} className="space-y-4">
          <FormGrid cols={3}>
            <FormField label={t("settings.supportEmail")} htmlFor="ct-email" error={e.email}>
              <Input id="ct-email" dir="ltr" type="email" {...form.register("email")} aria-invalid={!!e.email} />
            </FormField>
            <FormField label={t("settings.supportPhone")} htmlFor="ct-phone" error={e.phone}>
              <Input id="ct-phone" dir="ltr" type="tel" {...form.register("phone")} />
            </FormField>
            <FormField label={t("settings.whatsapp")} htmlFor="ct-wa" error={e.whatsapp}>
              <Input id="ct-wa" dir="ltr" type="tel" {...form.register("whatsapp")} />
            </FormField>
          </FormGrid>
          <FormGrid>
            <FormField label={t("settings.workingHoursEn")} htmlFor="ct-whEn">
              <Input id="ct-whEn" {...form.register("workingHoursEn")} />
            </FormField>
            <FormField label={t("settings.workingHoursAr")} htmlFor="ct-whAr">
              <Input id="ct-whAr" dir="rtl" {...form.register("workingHoursAr")} />
            </FormField>
            <FormField label={t("settings.addressEn")} htmlFor="ct-aEn">
              <Input id="ct-aEn" {...form.register("addressEn")} />
            </FormField>
            <FormField label={t("settings.addressAr")} htmlFor="ct-aAr">
              <Input id="ct-aAr" dir="rtl" {...form.register("addressAr")} />
            </FormField>
          </FormGrid>
        </fieldset>
        <SaveBar editable={editable} pending={save.isPending} dirty={form.formState.isDirty} rows={rows} settingKey="CONTACT_INFO" />
      </form>
    </FormSection>
  );
}

// ---------------------------------------------------------------- Social
const SOCIAL_KEYS = ["instagram", "tiktok", "snapchat", "x", "facebook", "youtube"] as const;

function SocialForm({ rows, editable }: { rows: AppSetting[]; editable: boolean }) {
  const { t } = useT();
  const value = settingObject<SocialLinksValue>(rows, "SOCIAL_LINKS");
  const schema = useMemo(() => {
    const url = z
      .string()
      .trim()
      .regex(/^https?:\/\/\S+$/i, t("settings.invalidUrl"))
      .or(z.literal(""));
    return z.object(Object.fromEntries(SOCIAL_KEYS.map((k) => [k, url])) as Record<(typeof SOCIAL_KEYS)[number], typeof url>);
  }, [t]);
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({ resolver: zodResolver(schema) });
  useEffect(() => {
    form.reset(Object.fromEntries(SOCIAL_KEYS.map((k) => [k, value[k] ?? ""])) as Values);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);
  const save = useSaveSetting("SOCIAL_LINKS");
  const e = form.formState.errors;

  return (
    <FormSection title={t("settings.social")} description={t("settings.socialHint")}>
      <form onSubmit={form.handleSubmit((v) => save.mutate({ ...value, ...v }))} className="space-y-4" noValidate>
        <fieldset disabled={!editable}>
          <FormGrid>
            {SOCIAL_KEYS.map((k) => (
              <FormField key={k} label={t(`settings.${k}`)} htmlFor={`so-${k}`} error={e[k]}>
                <Input id={`so-${k}`} dir="ltr" type="url" placeholder="https://" {...form.register(k)} aria-invalid={!!e[k]} />
              </FormField>
            ))}
          </FormGrid>
        </fieldset>
        <SaveBar editable={editable} pending={save.isPending} dirty={form.formState.isDirty} rows={rows} settingKey="SOCIAL_LINKS" />
      </form>
    </FormSection>
  );
}

// ---------------------------------------------------------------- Account
function AccountTab() {
  const { t } = useT();
  return (
    <div className="space-y-4">
      <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="font-semibold">{t("settings.account")}</p>
          <p className="text-sm text-muted-foreground">{t("settings.accountHint")}</p>
        </div>
        <Button asChild variant="outline">
          <Link href="/profile">
            <UserRound /> {t("settings.openProfile")}
          </Link>
        </Button>
      </Card>
      <ChangePasswordForm />
    </div>
  );
}

export function SettingsView() {
  const { t } = useT();
  const can = usePermission();
  const editable = can("settings:update");
  const settings = useSettings();
  const [tab, setTab] = useState("store");

  const storeTabs = (render: (rows: AppSetting[]) => React.ReactNode) => {
    if (settings.isLoading) return <CardSkeleton rows={6} />;
    if (settings.isError || !settings.data)
      return (
        <Card>
          <ErrorState error={settings.error} onRetry={() => settings.refetch()} />
        </Card>
      );
    return (
      <div className="space-y-4">
        {!editable && <p className="rounded-btn bg-muted px-3 py-2 text-sm text-muted-foreground">{t("settings.readOnly")}</p>}
        {render(settings.data)}
      </div>
    );
  };

  const tabs = [
    { value: "store", label: t("settings.store"), icon: Store, render: () => storeTabs((rows) => <StoreForm rows={rows} editable={editable} />) },
    { value: "shipping", label: t("settings.shipping"), icon: Truck, render: () => storeTabs((rows) => <ShippingForm rows={rows} editable={editable} />) },
    { value: "currency", label: t("currency.title"), icon: Coins, render: () => <CurrencySettings /> },
    { value: "contact", label: t("settings.contact"), icon: Contact, render: () => storeTabs((rows) => <ContactForm rows={rows} editable={editable} />) },
    { value: "social", label: t("settings.social"), icon: Share2, render: () => storeTabs((rows) => <SocialForm rows={rows} editable={editable} />) },
    { value: "preferences", label: t("settings.preferences"), icon: Palette, render: () => <PreferencesCard description={t("settings.preferencesHint")} /> },
    { value: "account", label: t("settings.account"), icon: KeyRound, render: () => <AccountTab /> },
  ];

  return (
    <>
      <PageHeader title={t("settings.title")} description={t("settings.subtitle")} />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="w-full justify-start sm:w-auto">
          {tabs.map((x) => (
            <TabsTrigger key={x.value} value={x.value}>
              <x.icon aria-hidden /> {x.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {tabs.map((x) => (
          <TabsContent key={x.value} value={x.value}>
            {tab === x.value && x.render()}
          </TabsContent>
        ))}
      </Tabs>
    </>
  );
}
