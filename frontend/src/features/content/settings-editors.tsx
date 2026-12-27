"use client";

import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { usePermission } from "@/hooks/use-permission";
import type { AppSetting } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Card } from "@/components/ui/primitives";
import { FormField, FormGrid, FormSection, SwitchField } from "@/components/shared/form";
import { ErrorState, CardSkeleton } from "@/components/shared/states";
import {
  findSetting,
  settingObject,
  useSaveSetting,
  useSettings,
  type AppConfigValue,
  type LegalPageValue,
  type SettingKey,
} from "@/features/settings/use-settings";

function ReadOnlyNote() {
  const { t } = useT();
  return <p className="rounded-btn bg-muted px-3 py-2 text-sm text-muted-foreground">{t("content.readOnly")}</p>;
}

function LastUpdated({ row }: { row?: AppSetting }) {
  const { t } = useT();
  const f = useFormat();
  if (!row?.updatedAt) return null;
  return <p className="text-xs text-muted-foreground">{t("content.lastUpdated", { date: f.dateTime(row.updatedAt) })}</p>;
}

function LegalEditor({ settingKey, title, rows }: { settingKey: Extract<SettingKey, "TERMS" | "PRIVACY_POLICY">; title: string; rows: AppSetting[] }) {
  const { t } = useT();
  const can = usePermission();
  const editable = can("settings:update");
  const value = settingObject<LegalPageValue>(rows, settingKey);
  const form = useForm<LegalPageValue>({ defaultValues: { contentEn: "", contentAr: "" } });
  useEffect(() => {
    form.reset({ contentEn: value.contentEn ?? "", contentAr: value.contentAr ?? "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.contentEn, value.contentAr]);
  const save = useSaveSetting(settingKey);
  const idBase = settingKey.toLowerCase();

  return (
    <FormSection title={title}>
      <form onSubmit={form.handleSubmit((v) => save.mutate({ contentEn: v.contentEn ?? "", contentAr: v.contentAr ?? "" }))} className="space-y-4" noValidate>
        <FormGrid>
          <FormField label={t("content.contentEn")} htmlFor={`${idBase}-en`}>
            <Textarea id={`${idBase}-en`} rows={14} disabled={!editable} {...form.register("contentEn")} />
          </FormField>
          <FormField label={t("content.contentAr")} htmlFor={`${idBase}-ar`}>
            <Textarea id={`${idBase}-ar`} dir="rtl" rows={14} disabled={!editable} {...form.register("contentAr")} />
          </FormField>
        </FormGrid>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <LastUpdated row={findSetting(rows, settingKey)} />
          {editable && (
            <Button type="submit" loading={save.isPending} disabled={!form.formState.isDirty}>
              {t("common.save")}
            </Button>
          )}
        </div>
      </form>
    </FormSection>
  );
}

export function LegalTab() {
  const { t } = useT();
  const can = usePermission();
  const settings = useSettings();
  if (settings.isLoading) return <CardSkeleton rows={8} />;
  if (settings.isError || !settings.data)
    return (
      <Card>
        <ErrorState error={settings.error} onRetry={() => settings.refetch()} />
      </Card>
    );
  return (
    <div className="space-y-4">
      {!can("settings:update") && <ReadOnlyNote />}
      <LegalEditor settingKey="TERMS" title={t("content.terms")} rows={settings.data} />
      <LegalEditor settingKey="PRIVACY_POLICY" title={t("content.privacy")} rows={settings.data} />
    </div>
  );
}

const VERSION = /^\d+(\.\d+){0,3}$/;

export function AppConfigTab() {
  const { t } = useT();
  const can = usePermission();
  const editable = can("settings:update");
  const settings = useSettings();
  const value = settingObject<AppConfigValue>(settings.data, "APP_CONFIG");
  const form = useForm<Required<AppConfigValue>>({
    defaultValues: { minVersionAndroid: "", minVersionIos: "", maintenanceMode: false, maintenanceMessageEn: "", maintenanceMessageAr: "" },
  });
  useEffect(() => {
    if (!settings.data) return;
    form.reset({
      minVersionAndroid: value.minVersionAndroid ?? "",
      minVersionIos: value.minVersionIos ?? "",
      maintenanceMode: !!value.maintenanceMode,
      maintenanceMessageEn: value.maintenanceMessageEn ?? "",
      maintenanceMessageAr: value.maintenanceMessageAr ?? "",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.data]);
  const save = useSaveSetting("APP_CONFIG");
  const e = form.formState.errors;
  const versionRule = { validate: (v: string | boolean) => !v || VERSION.test(String(v)) || "1.4.0" };

  if (settings.isLoading) return <CardSkeleton rows={6} />;
  if (settings.isError)
    return (
      <Card>
        <ErrorState error={settings.error} onRetry={() => settings.refetch()} />
      </Card>
    );

  return (
    <div className="space-y-4">
      {!editable && <ReadOnlyNote />}
      <FormSection title={t("content.appConfig")}>
        <form
          onSubmit={form.handleSubmit((v) =>
            save.mutate({
              minVersionAndroid: v.minVersionAndroid.trim(),
              minVersionIos: v.minVersionIos.trim(),
              maintenanceMode: v.maintenanceMode,
              maintenanceMessageEn: v.maintenanceMessageEn.trim(),
              maintenanceMessageAr: v.maintenanceMessageAr.trim(),
            }),
          )}
          className="space-y-4"
          noValidate
        >
          <fieldset disabled={!editable} className="space-y-4">
            <FormGrid>
              <FormField label={t("content.minVersionAndroid")} htmlFor="ac-and" error={e.minVersionAndroid} hint={t("content.versionHint")}>
                <Input id="ac-and" dir="ltr" placeholder="1.0.0" {...form.register("minVersionAndroid", versionRule)} aria-invalid={!!e.minVersionAndroid} />
              </FormField>
              <FormField label={t("content.minVersionIos")} htmlFor="ac-ios" error={e.minVersionIos} hint={t("content.versionHint")}>
                <Input id="ac-ios" dir="ltr" placeholder="1.0.0" {...form.register("minVersionIos", versionRule)} aria-invalid={!!e.minVersionIos} />
              </FormField>
            </FormGrid>
            <SwitchField control={form.control} name="maintenanceMode" label={t("content.maintenanceMode")} description={t("content.maintenanceHint")} />
            <FormGrid>
              <FormField label={t("content.maintenanceMessageEn")} htmlFor="ac-mEn">
                <Textarea id="ac-mEn" rows={3} {...form.register("maintenanceMessageEn")} />
              </FormField>
              <FormField label={t("content.maintenanceMessageAr")} htmlFor="ac-mAr">
                <Textarea id="ac-mAr" dir="rtl" rows={3} {...form.register("maintenanceMessageAr")} />
              </FormField>
            </FormGrid>
          </fieldset>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <LastUpdated row={findSetting(settings.data, "APP_CONFIG")} />
            {editable && (
              <Button type="submit" loading={save.isPending} disabled={!form.formState.isDirty}>
                {t("common.save")}
              </Button>
            )}
          </div>
        </form>
      </FormSection>
    </div>
  );
}
