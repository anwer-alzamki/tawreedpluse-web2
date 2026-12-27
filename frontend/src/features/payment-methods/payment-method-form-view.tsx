"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertCircle,
  CheckCircle2,
  CreditCard,
  Landmark,
  Phone,
  Save,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { useT } from "@/lib/i18n";
import {
  createPaymentMethodSchema,
  PAYMENT_DELIVERY_METHODS,
  PAYMENT_FEE_TYPES,
  PAYMENT_METHOD_TYPES,
  type PaymentMethodFormValues,
} from "@/schemas/payment-methods.schema";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/primitives";
import { PageHeader } from "@/components/shared/page-header";
import { FormField, FormGrid, FormSection, SwitchField } from "@/components/shared/form";
import { ImageUploader } from "@/components/shared/image-uploader";
import { MediaImage } from "@/components/shared/media-image";
import { ErrorState, PageSkeleton } from "@/components/shared/states";
import {
  buildPaymentMethodPayload,
  extractPaymentApiErrors,
  formatFeeSummary,
  parseCitiesInput,
} from "./payment-methods-helpers";
import {
  useCreatePaymentMethod,
  usePaymentMethod,
  useUpdatePaymentMethod,
} from "./use-payment-methods";

interface PaymentMethodFormViewProps {
  mode: "create" | "edit";
  methodId?: string;
}

const EMPTY_VALUES: PaymentMethodFormValues = {
  code: "",
  type: "BANK_TRANSFER",
  nameAr: "",
  nameEn: "",
  providerNameAr: "",
  providerNameEn: "",
  descriptionAr: "",
  descriptionEn: "",
  instructionsAr: "",
  instructionsEn: "",
  logoUrl: null,
  beneficiaryName: "",
  accountNumber: "",
  iban: "",
  walletNumber: "",
  phoneNumber: "",
  transferDetailsAr: "",
  transferDetailsEn: "",
  feeType: "NONE",
  feeValue: "0.00",
  availableCitiesText: "",
  allowedDeliveryMethods: [],
  minOrderAmount: "",
  maxOrderAmount: "",
  requiresTransferProof: false,
  autoMarkPaidOnDelivery: false,
  isActive: true,
  sortOrder: 0,
};

export function PaymentMethodFormView({ mode, methodId }: PaymentMethodFormViewProps) {
  const { t, locale, pick } = useT();
  const router = useRouter();
  const isEdit = mode === "edit";
  const [serverError, setServerError] = useState<string | null>(null);

  const methodQuery = usePaymentMethod(methodId, isEdit);

  const schema = createPaymentMethodSchema({
    required: t("paymentMethods.validation.required"),
    nameMin: t("paymentMethods.validation.nameMin"),
    invalidCode: t("paymentMethods.validation.invalidCode"),
    invalidLogoUrl: t("paymentMethods.validation.invalidLogoUrl"),
    invalidPhone: t("paymentMethods.validation.invalidPhone"),
    invalidFee: t("paymentMethods.validation.invalidFee"),
    invalidPercentage: t("paymentMethods.validation.invalidPercentage"),
    invalidAmount: t("paymentMethods.validation.invalidAmount"),
    maxBelowMin: t("paymentMethods.validation.maxBelowMin"),
    invalidSortOrder: t("paymentMethods.validation.invalidSortOrder"),
  });

  const form = useForm<PaymentMethodFormValues>({
    resolver: zodResolver(schema),
    mode: "onTouched",
    shouldFocusError: true,
    defaultValues: EMPTY_VALUES,
  });

  useEffect(() => {
    if (!isEdit || !methodQuery.data) return;
    const m = methodQuery.data;
    setServerError(null);
    form.reset({
      code: m.code ?? "",
      type: m.type,
      nameAr: m.nameAr,
      nameEn: m.nameEn,
      providerNameAr: m.providerNameAr ?? "",
      providerNameEn: m.providerNameEn ?? "",
      descriptionAr: m.descriptionAr ?? "",
      descriptionEn: m.descriptionEn ?? "",
      instructionsAr: m.instructionsAr ?? "",
      instructionsEn: m.instructionsEn ?? "",
      logoUrl: m.logoUrl ?? null,
      beneficiaryName: m.beneficiaryName ?? "",
      accountNumber: m.accountNumber ?? "",
      iban: m.iban ?? "",
      walletNumber: m.walletNumber ?? "",
      phoneNumber: m.phoneNumber ?? "",
      transferDetailsAr: m.transferDetailsAr ?? "",
      transferDetailsEn: m.transferDetailsEn ?? "",
      feeType: m.feeType,
      feeValue: m.feeValue ?? "0.00",
      availableCitiesText: (m.availableCities ?? []).join(", "),
      allowedDeliveryMethods: m.allowedDeliveryMethods ?? [],
      minOrderAmount: m.minOrderAmount ?? "",
      maxOrderAmount: m.maxOrderAmount ?? "",
      requiresTransferProof: m.requiresTransferProof,
      autoMarkPaidOnDelivery: m.autoMarkPaidOnDelivery,
      isActive: m.isActive,
      sortOrder: m.sortOrder ?? 0,
    });
  }, [isEdit, methodQuery.data, form]);

  const navigateBack = () => router.push("/payment-methods");
  const createMutation = useCreatePaymentMethod(navigateBack);
  const updateMutation = useUpdatePaymentMethod(navigateBack);
  const isSubmitting = createMutation.isPending || updateMutation.isPending;

  const [
    type,
    nameAr,
    nameEn,
    providerNameAr,
    providerNameEn,
    instructionsAr,
    instructionsEn,
    logoUrl,
    beneficiaryName,
    accountNumber,
    walletNumber,
    phoneNumber,
    feeType,
    feeValue,
    availableCitiesText,
    allowedDeliveryMethods,
    isActive,
  ] = useWatch({
    control: form.control,
    name: [
      "type",
      "nameAr",
      "nameEn",
      "providerNameAr",
      "providerNameEn",
      "instructionsAr",
      "instructionsEn",
      "logoUrl",
      "beneficiaryName",
      "accountNumber",
      "walletNumber",
      "phoneNumber",
      "feeType",
      "feeValue",
      "availableCitiesText",
      "allowedDeliveryMethods",
      "isActive",
    ],
  });

  if (isEdit && methodQuery.isLoading) return <PageSkeleton />;
  if (isEdit && methodQuery.isError) {
    return <ErrorState error={methodQuery.error} onRetry={() => void methodQuery.refetch()} />;
  }

  const loadedName = methodQuery.data ? pick(methodQuery.data, "name") || methodQuery.data.nameEn : undefined;
  const previewName =
    locale === "ar"
      ? nameAr?.trim() || nameEn?.trim() || t("paymentMethods.form.unnamedMethod")
      : nameEn?.trim() || nameAr?.trim() || t("paymentMethods.form.unnamedMethod");
  const previewProvider =
    locale === "ar"
      ? providerNameAr?.trim() || providerNameEn?.trim()
      : providerNameEn?.trim() || providerNameAr?.trim();
  const previewInstructions =
    locale === "ar"
      ? instructionsAr?.trim() || instructionsEn?.trim()
      : instructionsEn?.trim() || instructionsAr?.trim();
  const previewAccount = walletNumber?.trim() || accountNumber?.trim() || phoneNumber?.trim() || null;
  const previewCities = parseCitiesInput(availableCitiesText);
  const previewFee = formatFeeSummary(feeType ?? "NONE", feeValue, t("paymentMethods.freeFee"));

  const errors = form.formState.errors;

  const handleSubmit = form.handleSubmit(async (values) => {
    setServerError(null);
    const payload = buildPaymentMethodPayload(values);
    try {
      if (isEdit && methodId) {
        await updateMutation.mutateAsync({ id: methodId, body: payload });
      } else {
        await createMutation.mutateAsync(payload);
      }
    } catch (err) {
      const parsed = extractPaymentApiErrors(err);
      for (const [field, message] of Object.entries(parsed.fieldErrors)) {
        if (field in values) {
          form.setError(field as keyof PaymentMethodFormValues, { type: "server", message });
        }
      }
      setServerError(parsed.formMessage ?? t("paymentMethods.validation.fixFields"));
    }
  });

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-6"
      aria-labelledby="pm-form-heading"
      noValidate
    >
      <PageHeader
        backHref="/payment-methods"
        title={
          <span id="pm-form-heading">
            {isEdit ? t("paymentMethods.editTitle") : t("paymentMethods.createTitle")}
          </span>
        }
        description={
          isEdit
            ? loadedName || t("paymentMethods.form.editDescription")
            : t("paymentMethods.form.createDescription")
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" asChild disabled={isSubmitting}>
              <Link href="/payment-methods">{t("common.cancel")}</Link>
            </Button>
            <Button type="submit" loading={isSubmitting}>
              <Save aria-hidden />
              {isEdit ? t("common.save") : t("paymentMethods.add")}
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
          {/* Section 1: Identity, Type & Branding */}
          <FormSection
            title={t("paymentMethods.sections.identity")}
            description={t("paymentMethods.sections.identityHint")}
          >
            <div className="grid gap-5 md:grid-cols-[180px_1fr]">
              <div className="space-y-3">
                <FormField
                  label={t("paymentMethods.fields.logo")}
                  hint={t("paymentMethods.fields.logoHint")}
                >
                  <Controller
                    control={form.control}
                    name="logoUrl"
                    render={({ field }) => (
                      <ImageUploader
                        value={field.value}
                        onChange={field.onChange}
                        folder="payment-methods"
                        label={t("paymentMethods.fields.logo")}
                        aspect="aspect-square"
                        className="max-w-[180px]"
                      />
                    )}
                  />
                </FormField>
                <FormField
                  label={t("paymentMethods.fields.logoUrlDirect")}
                  htmlFor="pm-logo-url"
                  error={errors.logoUrl?.message}
                >
                  <Input
                    id="pm-logo-url"
                    type="url"
                    inputMode="url"
                    dir="ltr"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="https://..."
                    aria-invalid={errors.logoUrl ? "true" : "false"}
                    aria-describedby={errors.logoUrl ? "pm-logo-url-error" : undefined}
                    value={logoUrl ?? ""}
                    onChange={(e) =>
                      form.setValue("logoUrl", e.target.value || null, {
                        shouldDirty: true,
                        shouldValidate: true,
                      })
                    }
                  />
                </FormField>
              </div>

              <div className="space-y-4">
                <FormGrid cols={2}>
                  <FormField
                    label={t("paymentMethods.fields.type")}
                    htmlFor="pm-type"
                    required
                    error={errors.type?.message}
                  >
                    <NativeSelect
                      id="pm-type"
                      aria-invalid={errors.type ? "true" : "false"}
                      aria-describedby={errors.type ? "pm-type-error" : undefined}
                      {...form.register("type")}
                    >
                      {PAYMENT_METHOD_TYPES.map((mt) => (
                        <option key={mt} value={mt}>
                          {t(`paymentMethods.types.${mt}`)}
                        </option>
                      ))}
                    </NativeSelect>
                  </FormField>

                  <FormField
                    label={t("paymentMethods.fields.code")}
                    htmlFor="pm-code"
                    hint={t("paymentMethods.fields.codeHint")}
                    error={errors.code?.message}
                  >
                    <Input
                      id="pm-code"
                      dir="ltr"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder="kuraimi-bank"
                      aria-invalid={errors.code ? "true" : "false"}
                      aria-describedby={errors.code ? "pm-code-error" : undefined}
                      {...form.register("code")}
                    />
                  </FormField>
                </FormGrid>

                <FormGrid cols={2}>
                  <FormField
                    label={t("paymentMethods.fields.nameAr")}
                    htmlFor="pm-name-ar"
                    required
                    error={errors.nameAr?.message}
                  >
                    <Input
                      id="pm-name-ar"
                      dir="rtl"
                      required
                      aria-invalid={errors.nameAr ? "true" : "false"}
                      aria-describedby={errors.nameAr ? "pm-name-ar-error" : undefined}
                      {...form.register("nameAr")}
                    />
                  </FormField>

                  <FormField
                    label={t("paymentMethods.fields.nameEn")}
                    htmlFor="pm-name-en"
                    required
                    error={errors.nameEn?.message}
                  >
                    <Input
                      id="pm-name-en"
                      dir="ltr"
                      required
                      aria-invalid={errors.nameEn ? "true" : "false"}
                      aria-describedby={errors.nameEn ? "pm-name-en-error" : undefined}
                      {...form.register("nameEn")}
                    />
                  </FormField>
                </FormGrid>
              </div>
            </div>

            <FormGrid cols={2}>
              <FormField
                label={t("paymentMethods.fields.providerNameAr")}
                htmlFor="pm-provider-ar"
                error={errors.providerNameAr?.message}
              >
                <Input
                  id="pm-provider-ar"
                  dir="rtl"
                  aria-invalid={errors.providerNameAr ? "true" : "false"}
                  {...form.register("providerNameAr")}
                />
              </FormField>

              <FormField
                label={t("paymentMethods.fields.providerNameEn")}
                htmlFor="pm-provider-en"
                error={errors.providerNameEn?.message}
              >
                <Input
                  id="pm-provider-en"
                  dir="ltr"
                  aria-invalid={errors.providerNameEn ? "true" : "false"}
                  {...form.register("providerNameEn")}
                />
              </FormField>
            </FormGrid>

            <FormGrid cols={2}>
              <FormField
                label={t("paymentMethods.fields.descriptionAr")}
                htmlFor="pm-desc-ar"
                error={errors.descriptionAr?.message}
              >
                <Textarea
                  id="pm-desc-ar"
                  dir="rtl"
                  rows={2}
                  aria-invalid={errors.descriptionAr ? "true" : "false"}
                  {...form.register("descriptionAr")}
                />
              </FormField>

              <FormField
                label={t("paymentMethods.fields.descriptionEn")}
                htmlFor="pm-desc-en"
                error={errors.descriptionEn?.message}
              >
                <Textarea
                  id="pm-desc-en"
                  dir="ltr"
                  rows={2}
                  aria-invalid={errors.descriptionEn ? "true" : "false"}
                  {...form.register("descriptionEn")}
                />
              </FormField>
            </FormGrid>
          </FormSection>

          {/* Section 2: Account, Beneficiary & Transfer Information */}
          <FormSection
            title={t("paymentMethods.sections.accountDetails")}
            description={t("paymentMethods.sections.accountDetailsHint")}
          >
            <FormGrid cols={2}>
              <FormField
                label={t("paymentMethods.fields.beneficiaryName")}
                htmlFor="pm-beneficiary"
                error={errors.beneficiaryName?.message}
              >
                <Input
                  id="pm-beneficiary"
                  aria-invalid={errors.beneficiaryName ? "true" : "false"}
                  {...form.register("beneficiaryName")}
                />
              </FormField>

              <FormField
                label={t("paymentMethods.fields.phoneNumber")}
                htmlFor="pm-phone"
                error={errors.phoneNumber?.message}
              >
                <Input
                  id="pm-phone"
                  type="tel"
                  inputMode="tel"
                  dir="ltr"
                  autoComplete="tel"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="+967770001111"
                  aria-invalid={errors.phoneNumber ? "true" : "false"}
                  aria-describedby={errors.phoneNumber ? "pm-phone-error" : undefined}
                  {...form.register("phoneNumber")}
                />
              </FormField>
            </FormGrid>

            <FormGrid cols={3}>
              <FormField
                label={t("paymentMethods.fields.accountNumber")}
                htmlFor="pm-account"
                error={errors.accountNumber?.message}
              >
                <Input
                  id="pm-account"
                  type="text"
                  inputMode="text"
                  dir="ltr"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-invalid={errors.accountNumber ? "true" : "false"}
                  {...form.register("accountNumber")}
                />
              </FormField>

              <FormField
                label={t("paymentMethods.fields.iban")}
                htmlFor="pm-iban"
                error={errors.iban?.message}
              >
                <Input
                  id="pm-iban"
                  type="text"
                  dir="ltr"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  aria-invalid={errors.iban ? "true" : "false"}
                  {...form.register("iban")}
                />
              </FormField>

              <FormField
                label={t("paymentMethods.fields.walletNumber")}
                htmlFor="pm-wallet"
                error={errors.walletNumber?.message}
              >
                <Input
                  id="pm-wallet"
                  type="text"
                  inputMode="text"
                  dir="ltr"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-invalid={errors.walletNumber ? "true" : "false"}
                  {...form.register("walletNumber")}
                />
              </FormField>
            </FormGrid>

            <FormGrid cols={2}>
              <FormField
                label={t("paymentMethods.fields.transferDetailsAr")}
                htmlFor="pm-transfer-ar"
                error={errors.transferDetailsAr?.message}
              >
                <Textarea
                  id="pm-transfer-ar"
                  dir="rtl"
                  rows={2}
                  aria-invalid={errors.transferDetailsAr ? "true" : "false"}
                  {...form.register("transferDetailsAr")}
                />
              </FormField>

              <FormField
                label={t("paymentMethods.fields.transferDetailsEn")}
                htmlFor="pm-transfer-en"
                error={errors.transferDetailsEn?.message}
              >
                <Textarea
                  id="pm-transfer-en"
                  dir="ltr"
                  rows={2}
                  aria-invalid={errors.transferDetailsEn ? "true" : "false"}
                  {...form.register("transferDetailsEn")}
                />
              </FormField>
            </FormGrid>
          </FormSection>

          {/* Section 3: Customer Instructions & Behavior */}
          <FormSection
            title={t("paymentMethods.sections.instructions")}
            description={t("paymentMethods.sections.instructionsHint")}
          >
            <FormGrid cols={2}>
              <FormField
                label={t("paymentMethods.fields.instructionsAr")}
                htmlFor="pm-inst-ar"
                error={errors.instructionsAr?.message}
              >
                <Textarea
                  id="pm-inst-ar"
                  dir="rtl"
                  rows={4}
                  aria-invalid={errors.instructionsAr ? "true" : "false"}
                  {...form.register("instructionsAr")}
                />
              </FormField>

              <FormField
                label={t("paymentMethods.fields.instructionsEn")}
                htmlFor="pm-inst-en"
                error={errors.instructionsEn?.message}
              >
                <Textarea
                  id="pm-inst-en"
                  dir="ltr"
                  rows={4}
                  aria-invalid={errors.instructionsEn ? "true" : "false"}
                  {...form.register("instructionsEn")}
                />
              </FormField>
            </FormGrid>

            <FormGrid cols={2}>
              <SwitchField
                control={form.control}
                name="requiresTransferProof"
                label={t("paymentMethods.fields.requiresTransferProof")}
                description={t("paymentMethods.fields.requiresTransferProofHint")}
              />
              <SwitchField
                control={form.control}
                name="autoMarkPaidOnDelivery"
                label={t("paymentMethods.fields.autoMarkPaidOnDelivery")}
                description={t("paymentMethods.fields.autoMarkPaidOnDeliveryHint")}
              />
            </FormGrid>
          </FormSection>
        </div>

        {/* Sticky Sidebar: Fees, Availability Rules & Live Preview */}
        <div className="space-y-6 xl:sticky xl:top-6 xl:self-start">
          <FormSection
            title={t("paymentMethods.sections.fees")}
            description={t("paymentMethods.sections.feesHint")}
          >
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-foreground">
                {t("paymentMethods.fields.feeType")}
              </legend>
              <div className="grid grid-cols-3 gap-2">
                {PAYMENT_FEE_TYPES.map((ft) => {
                  const selected = feeType === ft;
                  return (
                    <label
                      key={ft}
                      className={
                        selected
                          ? "flex cursor-pointer items-center justify-center gap-1.5 rounded-btn border border-primary bg-primary/10 px-2.5 py-2 text-xs font-semibold text-primary"
                          : "flex cursor-pointer items-center justify-center gap-1.5 rounded-btn border border-border px-2.5 py-2 text-xs font-medium text-muted-foreground hover:bg-muted/50"
                      }
                    >
                      <input
                        type="radio"
                        value={ft}
                        className="sr-only"
                        {...form.register("feeType")}
                      />
                      <span>{t(`paymentMethods.feeTypes.${ft}`)}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {feeType !== "NONE" && (
              <FormField
                label={
                  feeType === "PERCENTAGE"
                    ? t("paymentMethods.fields.feePercentage")
                    : t("paymentMethods.fields.feeFixedYer")
                }
                htmlFor="pm-fee-value"
                error={errors.feeValue?.message}
                required
              >
                <Input
                  id="pm-fee-value"
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder={feeType === "PERCENTAGE" ? "2.5" : "250.00"}
                  aria-invalid={errors.feeValue ? "true" : "false"}
                  aria-describedby={errors.feeValue ? "pm-fee-value-error" : undefined}
                  {...form.register("feeValue")}
                />
              </FormField>
            )}
          </FormSection>

          <FormSection
            title={t("paymentMethods.sections.availabilityRules")}
            description={t("paymentMethods.sections.availabilityRulesHint")}
          >
            <SwitchField
              control={form.control}
              name="isActive"
              label={t("paymentMethods.fields.isActive")}
              description={t("paymentMethods.fields.isActiveHint")}
            />

            <FormField
              label={t("paymentMethods.fields.availableCities")}
              htmlFor="pm-cities"
              hint={t("paymentMethods.fields.availableCitiesHint")}
              error={errors.availableCitiesText?.message}
            >
              <Input
                id="pm-cities"
                placeholder={t("paymentMethods.fields.availableCitiesPlaceholder")}
                aria-invalid={errors.availableCitiesText ? "true" : "false"}
                {...form.register("availableCitiesText")}
              />
            </FormField>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-foreground">
                {t("paymentMethods.fields.allowedDeliveryMethods")}
              </legend>
              <p className="text-xs text-muted-foreground">
                {t("paymentMethods.fields.allowedDeliveryMethodsHint")}
              </p>
              <div className="space-y-1.5 pt-1">
                {PAYMENT_DELIVERY_METHODS.map((dm) => {
                  const list = allowedDeliveryMethods ?? [];
                  const checked = list.includes(dm);
                  return (
                    <label
                      key={dm}
                      className="flex cursor-pointer items-center gap-2.5 rounded-btn border border-border/80 px-3 py-2 text-sm hover:bg-muted/40"
                    >
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-primary"
                        checked={checked}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? [...list, dm]
                            : list.filter((x) => x !== dm);
                          form.setValue("allowedDeliveryMethods", next, { shouldDirty: true });
                        }}
                      />
                      <span>{t(`delivery.methods.${dm}.title`)}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <FormGrid cols={2}>
              <FormField
                label={t("paymentMethods.fields.minOrderAmount")}
                htmlFor="pm-min-amount"
                error={errors.minOrderAmount?.message}
              >
                <Input
                  id="pm-min-amount"
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="0.00"
                  aria-invalid={errors.minOrderAmount ? "true" : "false"}
                  aria-describedby={errors.minOrderAmount ? "pm-min-amount-error" : undefined}
                  {...form.register("minOrderAmount")}
                />
              </FormField>

              <FormField
                label={t("paymentMethods.fields.maxOrderAmount")}
                htmlFor="pm-max-amount"
                error={errors.maxOrderAmount?.message}
              >
                <Input
                  id="pm-max-amount"
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="∞"
                  aria-invalid={errors.maxOrderAmount ? "true" : "false"}
                  aria-describedby={errors.maxOrderAmount ? "pm-max-amount-error" : undefined}
                  {...form.register("maxOrderAmount")}
                />
              </FormField>
            </FormGrid>

            <FormField
              label={t("common.sortOrder")}
              htmlFor="pm-sort-order"
              hint={t("paymentMethods.fields.sortOrderHint")}
              error={errors.sortOrder?.message}
            >
              <Input
                id="pm-sort-order"
                type="text"
                inputMode="numeric"
                dir="ltr"
                aria-invalid={errors.sortOrder ? "true" : "false"}
                aria-describedby={errors.sortOrder ? "pm-sort-order-error" : undefined}
                {...form.register("sortOrder")}
              />
            </FormField>
          </FormSection>

          {/* Live Customer Checkout Preview */}
          <Card className="border-primary/20 bg-primary/5" aria-live="polite">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                  <CreditCard className="h-4 w-4 text-primary" aria-hidden />
                  {t("paymentMethods.form.previewTitle")}
                </CardTitle>
                <Badge variant={isActive ? "success" : "muted"}>
                  {isActive ? (
                    <>
                      <CheckCircle2 className="h-3 w-3" aria-hidden />
                      {t("paymentMethods.customerAvailableShort")}
                    </>
                  ) : (
                    <>
                      <XCircle className="h-3 w-3" aria-hidden />
                      {t("paymentMethods.customerHiddenShort")}
                    </>
                  )}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                {t("paymentMethods.form.previewSubtitle")}
              </p>
            </CardHeader>
            <CardContent className="space-y-2.5 text-sm">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-card">
                  <MediaImage
                    src={logoUrl}
                    alt={previewName}
                    className="h-full w-full object-contain p-1"
                    fallback={<Landmark className="h-5 w-5 text-primary" aria-hidden />}
                  />
                </div>
                <div className="min-w-0">
                  <p className="truncate font-semibold text-foreground">{previewName}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {previewProvider || t(`paymentMethods.types.${type ?? "CUSTOM"}`)}
                  </p>
                </div>
              </div>

              {(beneficiaryName?.trim() || previewAccount) && (
                <div className="space-y-0.5 rounded-lg border border-border/70 bg-card/80 px-3 py-2 text-xs">
                  {beneficiaryName?.trim() && (
                    <p className="font-medium text-foreground">{beneficiaryName.trim()}</p>
                  )}
                  {previewAccount && (
                    <p className="flex items-center gap-1 font-mono text-muted-foreground" dir="ltr">
                      <Phone className="h-3 w-3" aria-hidden /> {previewAccount}
                    </p>
                  )}
                </div>
              )}

              {previewInstructions && (
                <p className="line-clamp-3 whitespace-pre-line text-xs text-muted-foreground">
                  {previewInstructions}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2.5 text-xs">
                <span className="text-muted-foreground">
                  {previewCities.length > 0
                    ? previewCities.join(", ")
                    : t("paymentMethods.allCitiesLabel")}
                </span>
                <Badge variant="outline">{previewFee}</Badge>
              </div>
            </CardContent>
          </Card>

          {isEdit && (
            <div className="flex items-start gap-2 rounded-xl border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
              <span>{t("paymentMethods.snapshotImmutableNotice")}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 xl:hidden">
            <Button type="button" variant="outline" asChild disabled={isSubmitting}>
              <Link href="/payment-methods">{t("common.cancel")}</Link>
            </Button>
            <Button type="submit" loading={isSubmitting}>
              <Save aria-hidden />
              {isEdit ? t("common.save") : t("paymentMethods.add")}
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
}
