"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, MapPin, Pencil, Phone, RotateCcw } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { usePermission } from "@/hooks/use-permission";
import {
  createPickupPointSchema,
  type PickupPointFormValues,
} from "@/schemas/delivery.schema";
import type { PickupPoint } from "@/types/models";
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
import { Badge } from "@/components/ui/primitives";
import { FormField, FormGrid, SwitchField } from "@/components/shared/form";
import { MoneyText } from "@/components/shared/money";
import { ActiveBadge } from "@/components/shared/status-badge";
import {
  buildPickupPointPayload,
  extractApiFieldErrors,
  getPickupPointFeeInfo,
} from "./delivery-helpers";
import { useCreatePickupPoint, useUpdatePickupPoint } from "./use-delivery";

interface PickupPointViewDialogProps {
  point: PickupPoint | null;
  defaultPickupFee?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEdit?: (point: PickupPoint) => void;
}

export function PickupPointViewDialog({
  point,
  defaultPickupFee,
  open,
  onOpenChange,
  onEdit,
}: PickupPointViewDialogProps) {
  const { t, pick } = useT();
  const f = useFormat();
  const can = usePermission();

  if (!point) return null;

  const feeInfo = getPickupPointFeeInfo(point, defaultPickupFee);
  const localizedName = pick(point, "name") || point.nameEn;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pe-6">
            <DialogTitle>{t("delivery.pickupPoints.viewTitle")}</DialogTitle>
            <ActiveBadge active={point.isActive} />
          </div>
          <DialogDescription>{localizedName}</DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-5 text-sm">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-border p-3">
              <p className="text-xs font-medium text-muted-foreground">
                {t("delivery.pickupPoints.fields.nameAr")}
              </p>
              <p className="mt-1 font-semibold" dir="rtl">
                {point.nameAr}
              </p>
              {point.descriptionAr && (
                <p className="mt-1.5 text-xs text-muted-foreground" dir="rtl">
                  {point.descriptionAr}
                </p>
              )}
            </div>
            <div className="rounded-lg border border-border p-3">
              <p className="text-xs font-medium text-muted-foreground">
                {t("delivery.pickupPoints.fields.nameEn")}
              </p>
              <p className="mt-1 font-semibold" dir="ltr">
                {point.nameEn}
              </p>
              {point.descriptionEn && (
                <p className="mt-1.5 text-xs text-muted-foreground" dir="ltr">
                  {point.descriptionEn}
                </p>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-muted/40 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                {t("delivery.pickupPoints.columns.fee")}
              </span>
              <Badge variant={feeInfo.usesIndividualFee ? "info" : "muted"}>
                {feeInfo.usesIndividualFee
                  ? t("delivery.pickupPoints.individualFeeBadge")
                  : t("delivery.pickupPoints.defaultFeeBadge")}
              </Badge>
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <MoneyText
                value={feeInfo.feeAmount}
                currency="YER"
                className="text-lg font-bold"
              />
              <span className="text-xs text-muted-foreground">
                {feeInfo.usesIndividualFee
                  ? t("delivery.pickupPoints.usingIndividualFee", {
                      fee: feeInfo.feeAmount,
                    })
                  : t("delivery.pickupPoints.usingDefaultFee", {
                      fee: feeInfo.feeAmount,
                    })}
              </span>
            </div>
          </div>

          <dl className="grid gap-3 sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted-foreground">
                {t("delivery.pickupPoints.fields.city")}
              </dt>
              <dd className="mt-0.5 font-medium">{point.city}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                {t("delivery.pickupPoints.fields.area")}
              </dt>
              <dd className="mt-0.5 font-medium">{point.area}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs text-muted-foreground">
                {t("delivery.pickupPoints.fields.fullAddress")}
              </dt>
              <dd className="mt-0.5 flex items-start gap-1.5">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                <span>{point.fullAddress}</span>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                {t("delivery.pickupPoints.fields.contactPhone")}
              </dt>
              <dd className="mt-0.5 flex items-center gap-1.5" dir="ltr">
                <Phone className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                <span>{point.contactPhone}</span>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                {t("delivery.pickupPoints.fields.coordinates")}
              </dt>
              <dd className="mt-0.5 font-mono text-xs" dir="ltr">
                {point.latitude !== null &&
                point.latitude !== undefined &&
                point.longitude !== null &&
                point.longitude !== undefined
                  ? `${point.latitude}, ${point.longitude}`
                  : t("delivery.pickupPoints.fields.notSet")}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                {t("delivery.pickupPoints.fields.sortOrder")}
              </dt>
              <dd className="mt-0.5">{f.number(point.sortOrder)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                {t("delivery.pickupPoints.fields.updatedAt")}
              </dt>
              <dd className="mt-0.5">{f.dateTime(point.updatedAt)}</dd>
            </div>
          </dl>
        </DialogBody>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.close")}
          </Button>
          {can("delivery:update") && onEdit && (
            <Button
              type="button"
              onClick={() => {
                onOpenChange(false);
                onEdit(point);
              }}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden />
              {t("common.edit")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface PickupPointFormDialogProps {
  mode: "create" | "edit";
  point: PickupPoint | null;
  defaultPickupFee?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function PickupPointFormDialog({
  mode,
  point,
  defaultPickupFee,
  open,
  onOpenChange,
}: PickupPointFormDialogProps) {
  const { t } = useT();
  const [serverError, setServerError] = useState<string | null>(null);

  const schema = createPickupPointSchema({
    required: t("delivery.pickupPoints.validation.required"),
    nameMin: t("delivery.pickupPoints.validation.nameMin"),
    addressMin: t("delivery.pickupPoints.validation.addressMin"),
    invalidFee: t("delivery.pickupPoints.validation.invalidFee"),
    invalidPhone: t("delivery.pickupPoints.validation.invalidPhone"),
    invalidLat: t("delivery.pickupPoints.validation.invalidLat"),
    invalidLng: t("delivery.pickupPoints.validation.invalidLng"),
    coordinatesPair: t("delivery.pickupPoints.validation.coordinatesPair"),
    invalidSortOrder: t("delivery.pickupPoints.validation.invalidSortOrder"),
  });

  const form = useForm<PickupPointFormValues>({
    resolver: zodResolver(schema),
    mode: "onTouched",
    defaultValues: {
      nameAr: "",
      nameEn: "",
      descriptionAr: "",
      descriptionEn: "",
      city: "",
      area: "",
      fullAddress: "",
      contactPhone: "",
      latitude: "",
      longitude: "",
      fee: "",
      isActive: true,
      sortOrder: 0,
    },
  });

  useEffect(() => {
    if (!open) return;
    setServerError(null);

    if (mode === "edit" && point) {
      form.reset({
        nameAr: point.nameAr,
        nameEn: point.nameEn,
        descriptionAr: point.descriptionAr ?? "",
        descriptionEn: point.descriptionEn ?? "",
        city: point.city,
        area: point.area,
        fullAddress: point.fullAddress,
        contactPhone: point.contactPhone,
        latitude:
          point.latitude !== null && point.latitude !== undefined
            ? String(point.latitude)
            : "",
        longitude:
          point.longitude !== null && point.longitude !== undefined
            ? String(point.longitude)
            : "",
        fee: point.fee !== null && point.fee !== undefined ? String(point.fee) : "",
        isActive: point.isActive,
        sortOrder: point.sortOrder ?? 0,
      });
    } else {
      form.reset({
        nameAr: "",
        nameEn: "",
        descriptionAr: "",
        descriptionEn: "",
        city: "",
        area: "",
        fullAddress: "",
        contactPhone: "",
        latitude: "",
        longitude: "",
        fee: "",
        isActive: true,
        sortOrder: 0,
      });
    }
  }, [open, mode, point, form]);

  const closeCleanly = () => {
    setServerError(null);
    onOpenChange(false);
  };

  const createMutation = useCreatePickupPoint(closeCleanly);
  const updateMutation = useUpdatePickupPoint(closeCleanly);
  const isSubmitting = createMutation.isPending || updateMutation.isPending;

  const currentFeeInput = form.watch("fee") ?? "";
  const effectiveDefault = defaultPickupFee ?? "0.00";

  const handleSubmit = form.handleSubmit(async (values) => {
    setServerError(null);
    const payload = buildPickupPointPayload(values);
    try {
      if (mode === "create") {
        await createMutation.mutateAsync(payload);
      } else if (point) {
        await updateMutation.mutateAsync({ id: point.id, body: payload });
      }
    } catch (err) {
      const parsed = extractApiFieldErrors(err);
      for (const [field, message] of Object.entries(parsed.fieldErrors)) {
        if (field in values) {
          form.setError(field as keyof PickupPointFormValues, {
            type: "server",
            message,
          });
        }
      }
      setServerError(
        parsed.formMessage ?? t("delivery.pickupPoints.validation.fixFields"),
      );
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>
            {mode === "create"
              ? t("delivery.pickupPoints.createTitle")
              : t("delivery.pickupPoints.editTitle")}
          </DialogTitle>
          <DialogDescription>
            {t("delivery.pickupPoints.subtitle")}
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
                {t("delivery.pickupPoints.fields.identityLegend")}
              </legend>

              <FormGrid cols={2}>
                <FormField
                  label={t("delivery.pickupPoints.fields.nameAr")}
                  htmlFor="pp-name-ar"
                  required
                  error={form.formState.errors.nameAr?.message}
                >
                  <Input
                    id="pp-name-ar"
                    dir="rtl"
                    aria-invalid={!!form.formState.errors.nameAr || undefined}
                    {...form.register("nameAr")}
                  />
                </FormField>

                <FormField
                  label={t("delivery.pickupPoints.fields.nameEn")}
                  htmlFor="pp-name-en"
                  required
                  error={form.formState.errors.nameEn?.message}
                >
                  <Input
                    id="pp-name-en"
                    dir="ltr"
                    aria-invalid={!!form.formState.errors.nameEn || undefined}
                    {...form.register("nameEn")}
                  />
                </FormField>
              </FormGrid>

              <FormGrid cols={2}>
                <FormField
                  label={t("delivery.pickupPoints.fields.descriptionAr")}
                  htmlFor="pp-desc-ar"
                  error={form.formState.errors.descriptionAr?.message}
                >
                  <Textarea
                    id="pp-desc-ar"
                    dir="rtl"
                    rows={2}
                    aria-invalid={!!form.formState.errors.descriptionAr || undefined}
                    {...form.register("descriptionAr")}
                  />
                </FormField>

                <FormField
                  label={t("delivery.pickupPoints.fields.descriptionEn")}
                  htmlFor="pp-desc-en"
                  error={form.formState.errors.descriptionEn?.message}
                >
                  <Textarea
                    id="pp-desc-en"
                    dir="ltr"
                    rows={2}
                    aria-invalid={!!form.formState.errors.descriptionEn || undefined}
                    {...form.register("descriptionEn")}
                  />
                </FormField>
              </FormGrid>
            </fieldset>

            <fieldset className="space-y-4 border-t border-border pt-4">
              <legend className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t("delivery.pickupPoints.fields.locationLegend")}
              </legend>

              <FormGrid cols={2}>
                <FormField
                  label={t("delivery.pickupPoints.fields.city")}
                  htmlFor="pp-city"
                  required
                  error={form.formState.errors.city?.message}
                >
                  <Input
                    id="pp-city"
                    autoComplete="address-level2"
                    aria-invalid={!!form.formState.errors.city || undefined}
                    {...form.register("city")}
                  />
                </FormField>

                <FormField
                  label={t("delivery.pickupPoints.fields.area")}
                  htmlFor="pp-area"
                  required
                  error={form.formState.errors.area?.message}
                >
                  <Input
                    id="pp-area"
                    aria-invalid={!!form.formState.errors.area || undefined}
                    {...form.register("area")}
                  />
                </FormField>
              </FormGrid>

              <FormField
                label={t("delivery.pickupPoints.fields.fullAddress")}
                htmlFor="pp-address"
                required
                error={form.formState.errors.fullAddress?.message}
              >
                <Textarea
                  id="pp-address"
                  rows={2}
                  autoComplete="street-address"
                  aria-invalid={!!form.formState.errors.fullAddress || undefined}
                  {...form.register("fullAddress")}
                />
              </FormField>

              <FormGrid cols={3}>
                <FormField
                  label={t("delivery.pickupPoints.fields.contactPhone")}
                  htmlFor="pp-phone"
                  required
                  hint={t("delivery.pickupPoints.fields.contactPhoneHint")}
                  error={form.formState.errors.contactPhone?.message}
                >
                  <Input
                    id="pp-phone"
                    type="tel"
                    inputMode="tel"
                    dir="ltr"
                    autoComplete="tel"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder="+967770001111"
                    aria-invalid={!!form.formState.errors.contactPhone || undefined}
                    {...form.register("contactPhone")}
                  />
                </FormField>

                <FormField
                  label={t("delivery.pickupPoints.fields.latitude")}
                  htmlFor="pp-lat"
                  error={form.formState.errors.latitude?.message}
                >
                  <Input
                    id="pp-lat"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder="15.3694"
                    aria-invalid={!!form.formState.errors.latitude || undefined}
                    {...form.register("latitude")}
                  />
                </FormField>

                <FormField
                  label={t("delivery.pickupPoints.fields.longitude")}
                  htmlFor="pp-lng"
                  error={form.formState.errors.longitude?.message}
                >
                  <Input
                    id="pp-lng"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder="44.1910"
                    aria-invalid={!!form.formState.errors.longitude || undefined}
                    {...form.register("longitude")}
                  />
                </FormField>
              </FormGrid>
              <p className="text-xs text-muted-foreground">
                {t("delivery.pickupPoints.fields.coordinatesHint")}
              </p>
            </fieldset>

            <fieldset className="space-y-4 border-t border-border pt-4">
              <legend className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t("delivery.pickupPoints.fields.pricingLegend")}
              </legend>

              <FormGrid cols={2}>
                <FormField
                  label={t("delivery.pickupPoints.fields.fee")}
                  htmlFor="pp-fee"
                  hint={t("delivery.pickupPoints.fields.feeHint", {
                    fee: effectiveDefault,
                  })}
                  error={form.formState.errors.fee?.message}
                >
                  <div className="space-y-2">
                    <Input
                      id="pp-fee"
                      type="text"
                      inputMode="decimal"
                      dir="ltr"
                      autoComplete="off"
                      autoCorrect="off"
                      spellCheck={false}
                      placeholder={effectiveDefault}
                      aria-invalid={!!form.formState.errors.fee || undefined}
                      {...form.register("fee")}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <Badge variant={currentFeeInput.trim() ? "info" : "muted"}>
                        {currentFeeInput.trim()
                          ? t("delivery.pickupPoints.usingIndividualFee", {
                              fee: currentFeeInput.trim(),
                            })
                          : t("delivery.pickupPoints.usingDefaultFee", {
                              fee: effectiveDefault,
                            })}
                      </Badge>
                      {currentFeeInput.trim() !== "" && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            form.setValue("fee", "", {
                              shouldDirty: true,
                              shouldValidate: true,
                            })
                          }
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                          {t("delivery.pickupPoints.clearIndividualFee")}
                        </Button>
                      )}
                    </div>
                  </div>
                </FormField>

                <FormField
                  label={t("delivery.pickupPoints.fields.sortOrder")}
                  htmlFor="pp-sort-order"
                  error={form.formState.errors.sortOrder?.message}
                >
                  <Input
                    id="pp-sort-order"
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    aria-invalid={!!form.formState.errors.sortOrder || undefined}
                    {...form.register("sortOrder")}
                  />
                </FormField>
              </FormGrid>

              <SwitchField
                control={form.control}
                name="isActive"
                label={t("delivery.pickupPoints.fields.isActive")}
                description={t("delivery.pickupPoints.fields.isActiveHint")}
              />
            </fieldset>
          </DialogBody>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" loading={isSubmitting}>
              {mode === "create" ? t("delivery.pickupPoints.add") : t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
