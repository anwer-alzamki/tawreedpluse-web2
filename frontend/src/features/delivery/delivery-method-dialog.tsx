"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle } from "lucide-react";
import { useT } from "@/lib/i18n";
import {
  createDeliverySettingsSchema,
  type DeliverySettingsFormValues,
} from "@/schemas/delivery.schema";
import type { DeliverySettings } from "@/types/models";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { FormField, FormGrid, SwitchField } from "@/components/shared/form";
import {
  buildDeliverySettingsPayload,
  extractApiFieldErrors,
} from "./delivery-helpers";
import { useUpdateDeliveryMethod } from "./use-delivery";

interface DeliveryMethodDialogProps {
  setting: DeliverySettings | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function DeliveryMethodDialog({
  setting,
  open,
  onOpenChange,
}: DeliveryMethodDialogProps) {
  const { t, pick } = useT();
  const [serverError, setServerError] = useState<string | null>(null);

  const schema = createDeliverySettingsSchema({
    required: t("delivery.pickupPoints.validation.required"),
    nameMin: t("delivery.pickupPoints.validation.nameMin"),
    invalidFee: t("delivery.pickupPoints.validation.invalidFee"),
  });

  const form = useForm<DeliverySettingsFormValues>({
    resolver: zodResolver(schema),
    mode: "onTouched",
    defaultValues: {
      fee: "0.00",
      isEnabled: true,
      nameEn: "",
      nameAr: "",
      descriptionEn: "",
      descriptionAr: "",
    },
  });

  useEffect(() => {
    if (!open || !setting) return;
    setServerError(null);
    form.reset({
      fee: String(setting.fee ?? "0.00"),
      isEnabled: setting.isEnabled,
      nameEn: setting.nameEn,
      nameAr: setting.nameAr,
      descriptionEn: setting.descriptionEn ?? "",
      descriptionAr: setting.descriptionAr ?? "",
    });
  }, [open, setting, form]);

  const mutation = useUpdateDeliveryMethod(() => {
    setServerError(null);
    onOpenChange(false);
  });

  const handleSubmit = form.handleSubmit(async (values) => {
    if (!setting) return;
    setServerError(null);
    try {
      await mutation.mutateAsync({
        method: setting.method,
        body: buildDeliverySettingsPayload(values),
      });
    } catch (err) {
      const parsed = extractApiFieldErrors(err);
      for (const [field, message] of Object.entries(parsed.fieldErrors)) {
        if (field in values) {
          form.setError(field as keyof DeliverySettingsFormValues, {
            type: "server",
            message,
          });
        }
      }
      setServerError(parsed.formMessage ?? t("delivery.pickupPoints.validation.fixFields"));
    }
  });

  if (!setting) return null;

  const methodTitle =
    pick(setting, "name") || t(`delivery.methods.${setting.method}.title`);
  const feeLabel =
    setting.method === "PICKUP_POINT"
      ? t("delivery.defaultFeeLabel")
      : t("delivery.feeLabel");
  const feeHint =
    setting.method === "PICKUP_POINT"
      ? t("delivery.defaultFeeHint")
      : t("delivery.feeCurrencyHint");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>
            {t("delivery.editMethodTitle", { name: methodTitle })}
          </DialogTitle>
          <DialogDescription>
            {t(`delivery.methods.${setting.method}.subtitle`)}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden" noValidate>
          <DialogBody className="space-y-5">
            {serverError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive-soft p-3 text-sm text-destructive"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span>{serverError}</span>
              </div>
            )}

            <fieldset className="space-y-4">
              <legend className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t("delivery.methodConfigLegend")}
              </legend>

              <FormGrid cols={2}>
                <FormField
                  label={feeLabel}
                  htmlFor="method-fee"
                  required
                  hint={feeHint}
                  error={form.formState.errors.fee?.message}
                >
                  <Input
                    id="method-fee"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    aria-invalid={!!form.formState.errors.fee || undefined}
                    {...form.register("fee")}
                  />
                </FormField>

                <div className="flex items-start pt-1 md:pt-5">
                  <SwitchField
                    control={form.control}
                    name="isEnabled"
                    label={t("delivery.enabledToggle")}
                    description={t("delivery.enabledHint")}
                  />
                </div>
              </FormGrid>
            </fieldset>

            <fieldset className="space-y-4 border-t border-border pt-4">
              <legend className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t("delivery.methodIdentityLegend")}
              </legend>

              <FormGrid cols={2}>
                <FormField
                  label={t("delivery.nameEn")}
                  htmlFor="method-name-en"
                  required
                  error={form.formState.errors.nameEn?.message}
                >
                  <Input
                    id="method-name-en"
                    dir="ltr"
                    aria-invalid={!!form.formState.errors.nameEn || undefined}
                    {...form.register("nameEn")}
                  />
                </FormField>

                <FormField
                  label={t("delivery.nameAr")}
                  htmlFor="method-name-ar"
                  required
                  error={form.formState.errors.nameAr?.message}
                >
                  <Input
                    id="method-name-ar"
                    dir="rtl"
                    aria-invalid={!!form.formState.errors.nameAr || undefined}
                    {...form.register("nameAr")}
                  />
                </FormField>
              </FormGrid>

              <FormGrid cols={2}>
                <FormField
                  label={t("delivery.descriptionEn")}
                  htmlFor="method-desc-en"
                  error={form.formState.errors.descriptionEn?.message}
                >
                  <Textarea
                    id="method-desc-en"
                    dir="ltr"
                    rows={3}
                    aria-invalid={!!form.formState.errors.descriptionEn || undefined}
                    {...form.register("descriptionEn")}
                  />
                </FormField>

                <FormField
                  label={t("delivery.descriptionAr")}
                  htmlFor="method-desc-ar"
                  error={form.formState.errors.descriptionAr?.message}
                >
                  <Textarea
                    id="method-desc-ar"
                    dir="rtl"
                    rows={3}
                    aria-invalid={!!form.formState.errors.descriptionAr || undefined}
                    {...form.register("descriptionAr")}
                  />
                </FormField>
              </FormGrid>
            </fieldset>
          </DialogBody>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" loading={mutation.isPending}>
              {t("delivery.saveSettings")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
