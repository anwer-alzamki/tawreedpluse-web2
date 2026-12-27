"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertCircle,
  ExternalLink,
  MapPin,
  Phone,
  RotateCcw,
  Save,
  Store,
} from "lucide-react";
import { useT } from "@/lib/i18n";
import { isAmount } from "@/lib/currency";
import {
  createPickupPointSchema,
  type PickupPointFormValues,
} from "@/schemas/delivery.schema";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/primitives";
import { PageHeader } from "@/components/shared/page-header";
import {
  FormField,
  FormGrid,
  FormSection,
  SwitchField,
} from "@/components/shared/form";
import { MoneyText } from "@/components/shared/money";
import { ActiveBadge } from "@/components/shared/status-badge";
import { ErrorState, PageSkeleton } from "@/components/shared/states";
import {
  buildPickupPointPayload,
  extractApiFieldErrors,
} from "./delivery-helpers";
import {
  useCreatePickupPoint,
  useDeliverySettings,
  usePickupPoint,
  useUpdatePickupPoint,
} from "./use-delivery";

interface PickupPointFormViewProps {
  mode: "create" | "edit";
  pointId?: string;
}

const EMPTY_VALUES: PickupPointFormValues = {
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
};

function hasValidCoordinatePair(latStr?: string, lngStr?: string): boolean {
  const latRaw = (latStr ?? "").trim();
  const lngRaw = (lngStr ?? "").trim();
  if (!latRaw || !lngRaw) return false;
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  return (
    Number.isFinite(lat) &&
    lat >= -90 &&
    lat <= 90 &&
    Number.isFinite(lng) &&
    lng >= -180 &&
    lng <= 180
  );
}

export function PickupPointFormView({
  mode,
  pointId,
}: PickupPointFormViewProps) {
  const { t, locale, pick } = useT();
  const router = useRouter();
  const isEdit = mode === "edit";
  const [serverError, setServerError] = useState<string | null>(null);

  const settingsQuery = useDeliverySettings(true);
  const pointQuery = usePickupPoint(pointId, isEdit);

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
    defaultValues: EMPTY_VALUES,
  });

  useEffect(() => {
    if (!isEdit || !pointQuery.data) return;
    const p = pointQuery.data;
    setServerError(null);
    form.reset({
      nameAr: p.nameAr,
      nameEn: p.nameEn,
      descriptionAr: p.descriptionAr ?? "",
      descriptionEn: p.descriptionEn ?? "",
      city: p.city,
      area: p.area,
      fullAddress: p.fullAddress,
      contactPhone: p.contactPhone,
      latitude:
        p.latitude !== null && p.latitude !== undefined ? String(p.latitude) : "",
      longitude:
        p.longitude !== null && p.longitude !== undefined
          ? String(p.longitude)
          : "",
      fee: p.fee !== null && p.fee !== undefined ? String(p.fee) : "",
      isActive: p.isActive,
      sortOrder: p.sortOrder ?? 0,
    });
  }, [isEdit, pointQuery.data, form]);

  const navigateBack = () => {
    router.push("/delivery/pickup-points");
  };

  const createMutation = useCreatePickupPoint(navigateBack);
  const updateMutation = useUpdatePickupPoint(navigateBack);
  const isSubmitting = createMutation.isPending || updateMutation.isPending;

  const [
    nameAr,
    nameEn,
    city,
    area,
    fullAddress,
    contactPhone,
    latitude,
    longitude,
    feeInput,
    isActive,
  ] = useWatch({
    control: form.control,
    name: [
      "nameAr",
      "nameEn",
      "city",
      "area",
      "fullAddress",
      "contactPhone",
      "latitude",
      "longitude",
      "fee",
      "isActive",
    ],
  });

  if (isEdit && pointQuery.isLoading) {
    return <PageSkeleton />;
  }

  if (isEdit && pointQuery.isError) {
    return (
      <ErrorState
        error={pointQuery.error}
        onRetry={() => void pointQuery.refetch()}
      />
    );
  }

  const defaultPickupFee =
    settingsQuery.data?.find((s) => s.method === "PICKUP_POINT")?.fee ?? "0.00";
  const trimmedFee = (feeInput ?? "").trim();
  const usesIndividualFee = trimmedFee !== "";
  const validFeePreview = usesIndividualFee && isAmount(trimmedFee);
  const previewFeeValue = validFeePreview ? trimmedFee : defaultPickupFee;
  const coordsReady = hasValidCoordinatePair(latitude, longitude);

  const previewTitle =
    locale === "ar"
      ? nameAr?.trim() || nameEn?.trim() || t("delivery.pickupPoints.form.unnamedPoint")
      : nameEn?.trim() || nameAr?.trim() || t("delivery.pickupPoints.form.unnamedPoint");
  const previewLocation =
    [city?.trim(), area?.trim()].filter(Boolean).join(" · ") ||
    t("delivery.pickupPoints.form.noLocationYet");

  const loadedPointName = pointQuery.data
    ? pick(pointQuery.data, "name") || pointQuery.data.nameEn
    : undefined;

  const handleSubmit = form.handleSubmit(async (values) => {
    setServerError(null);
    const payload = buildPickupPointPayload(values);
    try {
      if (isEdit && pointId) {
        await updateMutation.mutateAsync({ id: pointId, body: payload });
      } else {
        await createMutation.mutateAsync(payload);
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
    <form onSubmit={handleSubmit} className="space-y-6" noValidate>
      <PageHeader
        backHref="/delivery/pickup-points"
        title={
          isEdit
            ? t("delivery.pickupPoints.editTitle")
            : t("delivery.pickupPoints.createTitle")
        }
        description={
          isEdit
            ? loadedPointName || t("delivery.pickupPoints.form.editDescription")
            : t("delivery.pickupPoints.form.createDescription")
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" asChild disabled={isSubmitting}>
              <Link href="/delivery/pickup-points">{t("common.cancel")}</Link>
            </Button>
            <Button type="submit" loading={isSubmitting}>
              <Save aria-hidden />
              {isEdit ? t("common.save") : t("delivery.pickupPoints.add")}
            </Button>
          </div>
        }
      />

      {serverError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive-soft p-3.5 text-sm text-destructive"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{serverError}</span>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-6">
          <FormSection title={t("delivery.pickupPoints.fields.identityLegend")}>
            <FormGrid cols={2}>
              <FormField
                label={t("delivery.pickupPoints.fields.nameAr")}
                htmlFor="pp-page-name-ar"
                required
                error={form.formState.errors.nameAr?.message}
              >
                <Input
                  id="pp-page-name-ar"
                  dir="rtl"
                  aria-invalid={!!form.formState.errors.nameAr || undefined}
                  {...form.register("nameAr")}
                />
              </FormField>

              <FormField
                label={t("delivery.pickupPoints.fields.nameEn")}
                htmlFor="pp-page-name-en"
                required
                error={form.formState.errors.nameEn?.message}
              >
                <Input
                  id="pp-page-name-en"
                  dir="ltr"
                  aria-invalid={!!form.formState.errors.nameEn || undefined}
                  {...form.register("nameEn")}
                />
              </FormField>
            </FormGrid>

            <FormGrid cols={2}>
              <FormField
                label={t("delivery.pickupPoints.fields.descriptionAr")}
                htmlFor="pp-page-desc-ar"
                error={form.formState.errors.descriptionAr?.message}
              >
                <Textarea
                  id="pp-page-desc-ar"
                  dir="rtl"
                  rows={3}
                  aria-invalid={
                    !!form.formState.errors.descriptionAr || undefined
                  }
                  {...form.register("descriptionAr")}
                />
              </FormField>

              <FormField
                label={t("delivery.pickupPoints.fields.descriptionEn")}
                htmlFor="pp-page-desc-en"
                error={form.formState.errors.descriptionEn?.message}
              >
                <Textarea
                  id="pp-page-desc-en"
                  dir="ltr"
                  rows={3}
                  aria-invalid={
                    !!form.formState.errors.descriptionEn || undefined
                  }
                  {...form.register("descriptionEn")}
                />
              </FormField>
            </FormGrid>
          </FormSection>

          <FormSection title={t("delivery.pickupPoints.fields.locationLegend")}>
            <FormGrid cols={2}>
              <FormField
                label={t("delivery.pickupPoints.fields.city")}
                htmlFor="pp-page-city"
                required
                error={form.formState.errors.city?.message}
              >
                <Input
                  id="pp-page-city"
                  autoComplete="address-level2"
                  aria-invalid={!!form.formState.errors.city || undefined}
                  {...form.register("city")}
                />
              </FormField>

              <FormField
                label={t("delivery.pickupPoints.fields.area")}
                htmlFor="pp-page-area"
                required
                error={form.formState.errors.area?.message}
              >
                <Input
                  id="pp-page-area"
                  aria-invalid={!!form.formState.errors.area || undefined}
                  {...form.register("area")}
                />
              </FormField>
            </FormGrid>

            <FormField
              label={t("delivery.pickupPoints.fields.fullAddress")}
              htmlFor="pp-page-address"
              required
              error={form.formState.errors.fullAddress?.message}
            >
              <Textarea
                id="pp-page-address"
                rows={3}
                autoComplete="street-address"
                aria-invalid={!!form.formState.errors.fullAddress || undefined}
                {...form.register("fullAddress")}
              />
            </FormField>

            <FormField
              label={t("delivery.pickupPoints.fields.contactPhone")}
              htmlFor="pp-page-phone"
              required
              hint={t("delivery.pickupPoints.fields.contactPhoneHint")}
              error={form.formState.errors.contactPhone?.message}
            >
              <Input
                id="pp-page-phone"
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

            <div className="space-y-3 rounded-xl border border-border bg-muted/30 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                  <MapPin className="h-4 w-4 text-primary" aria-hidden />
                  {t("delivery.pickupPoints.fields.coordinatesOptionalTitle")}
                </p>
                {coordsReady && (
                  <a
                    href={`https://www.google.com/maps?q=${encodeURIComponent(
                      `${(latitude ?? "").trim()},${(longitude ?? "").trim()}`,
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    {t("delivery.pickupPoints.fields.viewOnMap")}
                    <ExternalLink className="h-3 w-3" aria-hidden />
                  </a>
                )}
              </div>

              <FormGrid cols={2}>
                <FormField
                  label={t("delivery.pickupPoints.fields.latitude")}
                  htmlFor="pp-page-lat"
                  error={form.formState.errors.latitude?.message}
                >
                  <Input
                    id="pp-page-lat"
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
                  htmlFor="pp-page-lng"
                  error={form.formState.errors.longitude?.message}
                >
                  <Input
                    id="pp-page-lng"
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
            </div>
          </FormSection>
        </div>

        <div className="space-y-6 xl:sticky xl:top-6 xl:self-start">
          <FormSection
            title={t("delivery.pickupPoints.columns.fee")}
            description={t("delivery.pickupPoints.form.pricingDescription")}
          >
            <FormField
              label={t("delivery.pickupPoints.fields.fee")}
              htmlFor="pp-page-fee"
              hint={t("delivery.pickupPoints.fields.feeHint", {
                fee: defaultPickupFee,
              })}
              error={form.formState.errors.fee?.message}
            >
              <div className="space-y-2">
                <Input
                  id="pp-page-fee"
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder={defaultPickupFee}
                  aria-invalid={!!form.formState.errors.fee || undefined}
                  {...form.register("fee")}
                />
                {usesIndividualFee && (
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
            </FormField>

            <div
              className="space-y-2 rounded-xl border border-border bg-muted/50 p-3.5 text-sm"
              aria-live="polite"
            >
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>{t("delivery.pickupPoints.form.methodDefaultFee")}</span>
                <MoneyText value={defaultPickupFee} currency="YER" />
              </div>
              <div className="flex items-center justify-between gap-2 pt-1 font-medium">
                <span>{t("delivery.pickupPoints.form.effectivePointFee")}</span>
                <MoneyText
                  value={previewFeeValue}
                  currency="YER"
                  className="text-base font-bold text-foreground"
                />
              </div>
              <div className="pt-1">
                <Badge variant={usesIndividualFee ? "info" : "muted"}>
                  {usesIndividualFee
                    ? t("delivery.pickupPoints.individualFeeBadge")
                    : t("delivery.pickupPoints.defaultFeeBadge")}
                </Badge>
              </div>
            </div>
          </FormSection>

          <FormSection title={t("delivery.pickupPoints.form.availabilityLegend")}>
            <SwitchField
              control={form.control}
              name="isActive"
              label={t("delivery.pickupPoints.fields.isActive")}
              description={t("delivery.pickupPoints.fields.isActiveHint")}
            />

            <FormField
              label={t("delivery.pickupPoints.fields.sortOrder")}
              htmlFor="pp-page-sort-order"
              hint={t("delivery.pickupPoints.fields.sortOrderHint")}
              error={form.formState.errors.sortOrder?.message}
            >
              <Input
                id="pp-page-sort-order"
                type="text"
                inputMode="numeric"
                dir="ltr"
                aria-invalid={!!form.formState.errors.sortOrder || undefined}
                {...form.register("sortOrder")}
              />
            </FormField>
          </FormSection>

          <Card className="border-primary/20 bg-primary/5">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                  <Store className="h-4 w-4 text-primary" aria-hidden />
                  {t("delivery.pickupPoints.form.previewTitle")}
                </CardTitle>
                <ActiveBadge active={!!isActive} />
              </div>
              <p className="text-xs text-muted-foreground">
                {t("delivery.pickupPoints.form.previewSubtitle")}
              </p>
            </CardHeader>
            <CardContent className="space-y-2.5 text-sm">
              <div>
                <p className="font-semibold text-foreground">{previewTitle}</p>
                <p className="text-xs text-muted-foreground">{previewLocation}</p>
              </div>
              {fullAddress?.trim() && (
                <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                  <span className="line-clamp-2">{fullAddress.trim()}</span>
                </p>
              )}
              <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-2.5">
                {contactPhone?.trim() ? (
                  <span
                    className="flex items-center gap-1 font-mono text-xs text-muted-foreground"
                    dir="ltr"
                  >
                    <Phone className="h-3 w-3" aria-hidden />
                    {contactPhone.trim()}
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground">—</span>
                )}
                <MoneyText
                  value={previewFeeValue}
                  currency="YER"
                  className="font-semibold text-foreground"
                />
              </div>
            </CardContent>
          </Card>

          <div className="flex flex-wrap items-center justify-end gap-2 xl:hidden">
            <Button type="button" variant="outline" asChild disabled={isSubmitting}>
              <Link href="/delivery/pickup-points">{t("common.cancel")}</Link>
            </Button>
            <Button type="submit" loading={isSubmitting}>
              <Save aria-hidden />
              {isEdit ? t("common.save") : t("delivery.pickupPoints.add")}
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
}

