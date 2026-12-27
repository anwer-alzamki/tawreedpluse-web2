"use client";

import { useEffect, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Boxes, Save } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { brandsService, categoriesService, productsService, type ProductInput } from "@/services/catalog.service";
import { productSchema, type ProductValues } from "@/schemas/catalog.schema";
import type { Product } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { PageHeader } from "@/components/shared/page-header";
import { FormField, FormGrid, FormSection, SwitchField } from "@/components/shared/form";
import { ErrorState, PageSkeleton } from "@/components/shared/states";
import { MoneyText } from "@/components/shared/money";
import { BASE_CURRENCY, PRODUCT_CURRENCIES, marginPercent, subtractAmounts, toYer, type ProductCurrency } from "@/lib/currency";
import { Callout, RateLine, useExchangeRate } from "@/features/currency/currency-ui";
import { DraftImages, ProductImagesManager } from "./product-media";
import { DraftVariants, VariantsManager } from "./product-variants";

const EMPTY: ProductValues = {
  sku: "",
  barcode: "",
  nameEn: "",
  nameAr: "",
  descriptionEn: "",
  descriptionAr: "",
  shortDescEn: "",
  shortDescAr: "",
  categoryId: "",
  subcategoryId: "",
  brandId: "",
  currency: BASE_CURRENCY,
  purchasePrice: "",
  sellingPrice: "",
  discountPrice: "",
  stockQuantity: 0,
  minStockAlert: 5,
  status: "DRAFT",
  isFeatured: false,
  isBestSeller: false,
  isNewArrival: false,
  variants: [],
  imageUrls: [],
  priceChangeReason: "",
};

function toValues(p: Product): ProductValues {
  return {
    ...EMPTY,
    sku: p.sku,
    barcode: p.barcode ?? "",
    nameEn: p.nameEn,
    nameAr: p.nameAr,
    descriptionEn: p.descriptionEn ?? "",
    descriptionAr: p.descriptionAr ?? "",
    shortDescEn: p.shortDescEn ?? "",
    shortDescAr: p.shortDescAr ?? "",
    categoryId: p.categoryId,
    subcategoryId: p.subcategoryId ?? "",
    brandId: p.brandId ?? "",
    currency: p.currency ?? BASE_CURRENCY,
    purchasePrice: p.purchasePrice,
    sellingPrice: p.sellingPrice,
    discountPrice: p.discountPrice ?? "",
    stockQuantity: p.stockQuantity,
    minStockAlert: p.minStockAlert,
    status: p.status,
    isFeatured: p.isFeatured,
    isBestSeller: p.isBestSeller,
    isNewArrival: p.isNewArrival,
  };
}

/** Create (no productId) or edit an existing product. */
export function ProductForm({ productId }: { productId?: string }) {
  const { t, pick } = useT();
  const router = useRouter();
  const isEdit = !!productId;
  const product = useQuery({ queryKey: ["product", productId], queryFn: () => productsService.get(productId!), enabled: isEdit });
  const categories = useQuery({ queryKey: ["categories", "tree"], queryFn: () => categoriesService.tree() });
  const brands = useQuery({ queryKey: ["brands", "all"], queryFn: () => brandsService.list({ limit: 100 }) });

  const form = useForm<ProductValues>({ resolver: zodResolver(productSchema), defaultValues: EMPTY });
  const loaded = product.data;
  useEffect(() => {
    if (loaded) form.reset(toValues(loaded));
  }, [loaded, form]);

  const [categoryId, sellingPrice, discountPrice, purchasePrice, variants, sku, currency] = useWatch({
    control: form.control,
    name: ["categoryId", "sellingPrice", "discountPrice", "purchasePrice", "variants", "sku", "currency"],
  });
  const exchange = useExchangeRate();

  const topLevel = useMemo(() => categories.data ?? [], [categories.data]);
  const subcategories = useMemo(() => topLevel.find((c) => c.id === categoryId)?.children ?? [], [topLevel, categoryId]);

  // Live preview with exact decimal arithmetic (the API does the real conversion on save).
  const isSar = currency !== BASE_CURRENCY;
  const rate = isSar ? exchange.rate : null;
  const effective = discountPrice || sellingPrice || "";
  const yer = (amount: string) => toYer(amount, currency, rate);
  const effectiveYer = yer(effective);
  const costYer = yer(purchasePrice || "0");
  const profitYer = effectiveYer && costYer ? subtractAmounts(effectiveYer, costYer) : null;
  const margin = marginPercent(effective || "0", purchasePrice || "0");
  const currencyChanged = isEdit && !!loaded && currency !== loaded.currency;
  const surchargeExample = loaded?.variants?.find((v) => Number(v.additionalPrice) > 0)?.additionalPrice;
  const pricesChanged =
    isEdit &&
    loaded &&
    (currencyChanged ||
      sellingPrice !== loaded.sellingPrice ||
      purchasePrice !== loaded.purchasePrice ||
      (discountPrice || null) !== (loaded.discountPrice ?? null));

  const save = useApiMutation(
    (v: ProductValues) => {
      const common = {
        sku: v.sku,
        barcode: v.barcode || undefined,
        nameEn: v.nameEn,
        nameAr: v.nameAr,
        descriptionEn: v.descriptionEn ?? "",
        descriptionAr: v.descriptionAr ?? "",
        shortDescEn: v.shortDescEn || undefined,
        shortDescAr: v.shortDescAr || undefined,
        categoryId: v.categoryId,
        subcategoryId: v.subcategoryId || null,
        brandId: v.brandId || null,
        currency: v.currency,
        purchasePrice: v.purchasePrice,
        sellingPrice: v.sellingPrice,
        discountPrice: v.discountPrice || null,
        minStockAlert: v.minStockAlert,
        status: v.status,
        isFeatured: v.isFeatured,
        isBestSeller: v.isBestSeller,
        isNewArrival: v.isNewArrival,
      } satisfies Partial<ProductInput>;
      if (isEdit) return productsService.update(productId!, { ...common, priceChangeReason: v.priceChangeReason || undefined });
      return productsService.create({
        ...common,
        stockQuantity: v.variants.length ? undefined : v.stockQuantity,
        imageUrls: v.imageUrls.length ? v.imageUrls : undefined,
        variants: v.variants.length
          ? v.variants.map((x) => ({
              sku: x.sku,
              barcode: x.barcode || undefined,
              titleEn: x.titleEn,
              titleAr: x.titleAr,
              type: x.type,
              value: x.value,
              additionalPrice: x.additionalPrice,
              stockQuantity: x.stockQuantity,
              isActive: x.isActive,
            }))
          : undefined,
      });
    },
    {
      success: isEdit ? t("common.saved") : t("common.created"),
      invalidate: [["products"], ["product", productId], ["inventory"]],
      onSuccess: (p) => router.push(`/products/${p.id}`),
    },
  );

  if (isEdit && product.isLoading) return <PageSkeleton />;
  if (isEdit && (product.isError || !loaded)) return <ErrorState error={product.error} onRetry={() => product.refetch()} />;

  const e = form.formState.errors;
  const hasVariants = isEdit ? (loaded?.variants?.length ?? 0) > 0 : variants.length > 0;

  return (
    <form
      onSubmit={form.handleSubmit((v) => {
        // SAR prices need a rate; the API would refuse them too — say so before submitting.
        if (v.currency !== BASE_CURRENCY && !exchange.rate) {
          form.setError("currency", { message: t("currency.needsRate") });
          return;
        }
        save.mutate(v);
      })}
      noValidate
    >
      <PageHeader
        title={isEdit ? t("products.edit") : t("products.new")}
        description={isEdit ? pick(loaded, "name") : t("products.subtitle")}
        backHref={isEdit ? `/products/${productId}` : "/products"}
        actions={
          <>
            <Button type="button" variant="outline" asChild>
              <Link href={isEdit ? `/products/${productId}` : "/products"}>{t("common.cancel")}</Link>
            </Button>
            <Button type="submit" loading={save.isPending}>
              <Save /> {t("common.save")}
            </Button>
          </>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-6">
          <FormSection title={t("products.basicInfo")}>
            <FormGrid>
              <FormField label={t("common.nameEn")} htmlFor="p-nameEn" error={e.nameEn} required>
                <Input id="p-nameEn" {...form.register("nameEn")} aria-invalid={!!e.nameEn} />
              </FormField>
              <FormField label={t("common.nameAr")} htmlFor="p-nameAr" error={e.nameAr} required>
                <Input id="p-nameAr" dir="rtl" {...form.register("nameAr")} aria-invalid={!!e.nameAr} />
              </FormField>
              <FormField label={t("products.sku")} htmlFor="p-sku" error={e.sku} required>
                <Input id="p-sku" dir="ltr" className="font-mono uppercase" {...form.register("sku")} aria-invalid={!!e.sku} />
              </FormField>
              <FormField label={t("products.barcode")} htmlFor="p-barcode" error={e.barcode}>
                <Input id="p-barcode" dir="ltr" {...form.register("barcode")} />
              </FormField>
              <FormField label={t("products.shortDescEn")} htmlFor="p-sdEn" error={e.shortDescEn}>
                <Input id="p-sdEn" {...form.register("shortDescEn")} />
              </FormField>
              <FormField label={t("products.shortDescAr")} htmlFor="p-sdAr" error={e.shortDescAr}>
                <Input id="p-sdAr" dir="rtl" {...form.register("shortDescAr")} />
              </FormField>
              <FormField label={t("common.descriptionEn")} htmlFor="p-dEn" error={e.descriptionEn}>
                <Textarea id="p-dEn" rows={5} {...form.register("descriptionEn")} />
              </FormField>
              <FormField label={t("common.descriptionAr")} htmlFor="p-dAr" error={e.descriptionAr}>
                <Textarea id="p-dAr" dir="rtl" rows={5} {...form.register("descriptionAr")} />
              </FormField>
            </FormGrid>
          </FormSection>

          <FormSection title={t("products.pricing")} description={t("products.marginHint")}>
            <FormGrid cols={3}>
              <FormField label={t("currency.priceCurrency")} htmlFor="p-currency" error={e.currency} hint={t("currency.priceCurrencyHint")} required>
                <NativeSelect id="p-currency" {...form.register("currency")} aria-invalid={!!e.currency}>
                  {PRODUCT_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {t(`currency.name.${c}`)}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
            </FormGrid>
            <FormGrid cols={3}>
              <FormField label={`${t("products.purchasePrice")} (${currency})`} htmlFor="p-cost" error={e.purchasePrice} required>
                <Input id="p-cost" dir="ltr" inputMode="decimal" placeholder="0.00" {...form.register("purchasePrice")} aria-invalid={!!e.purchasePrice} />
              </FormField>
              <FormField label={`${t("products.sellingPrice")} (${currency})`} htmlFor="p-sell" error={e.sellingPrice} required>
                <Input id="p-sell" dir="ltr" inputMode="decimal" placeholder="0.00" {...form.register("sellingPrice")} aria-invalid={!!e.sellingPrice} />
              </FormField>
              <FormField label={`${t("products.discountPrice")} (${currency})`} htmlFor="p-disc" error={e.discountPrice} hint={t("common.optional")}>
                <Input id="p-disc" dir="ltr" inputMode="decimal" placeholder="0.00" {...form.register("discountPrice")} aria-invalid={!!e.discountPrice} />
              </FormField>
            </FormGrid>
            <PricePreview
              currency={currency}
              exchange={exchange}
              selling={sellingPrice}
              discount={discountPrice}
              effective={effective}
              effectiveYer={effectiveYer}
              sellingYer={yer(sellingPrice || "")}
              discountYer={discountPrice ? yer(discountPrice) : null}
              costYer={costYer}
              profitYer={profitYer}
              margin={margin}
            />
            {currencyChanged && surchargeExample && (
              <Callout>{t("currency.currencyChangeWarning", { from: loaded!.currency, to: currency, example: surchargeExample })}</Callout>
            )}
            {pricesChanged && (
              <FormField label={t("products.priceChangeReason")} htmlFor="p-reason" error={e.priceChangeReason} hint={t("products.priceChangeHint")}>
                <Input id="p-reason" {...form.register("priceChangeReason")} />
              </FormField>
            )}
          </FormSection>

          <FormSection title={t("products.media")}>
            {isEdit ? (
              <ProductImagesManager productId={productId!} images={loaded?.images ?? []} />
            ) : (
              <Controller control={form.control} name="imageUrls" render={({ field }) => <DraftImages value={field.value} onChange={field.onChange} />} />
            )}
          </FormSection>

          <FormSection title={t("products.variants")}>
            {isEdit ? (
              <VariantsManager productId={productId!} variants={loaded?.variants ?? []} baseSku={loaded?.sku ?? ""} currency={loaded!.currency} />
            ) : (
              <DraftVariants control={form.control} register={form.register} errors={e} baseSku={sku} currency={currency} rate={rate} />
            )}
          </FormSection>
        </div>

        <div className="space-y-6">
          <FormSection title={t("products.organization")}>
            <FormField label={t("common.status")} htmlFor="p-status">
              <NativeSelect id="p-status" {...form.register("status")}>
                {(["DRAFT", "ACTIVE", "ARCHIVED"] as const).map((s) => (
                  <option key={s} value={s}>
                    {t(`status.${s}`)}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField label={t("products.category")} htmlFor="p-cat" error={e.categoryId} required>
              <NativeSelect
                id="p-cat"
                {...form.register("categoryId", { onChange: () => form.setValue("subcategoryId", "") })}
                aria-invalid={!!e.categoryId}
              >
                <option value="">{t("products.selectCategory")}</option>
                {topLevel.map((c) => (
                  <option key={c.id} value={c.id}>
                    {pick(c, "name")}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField label={t("products.subcategory")} htmlFor="p-sub" error={e.subcategoryId}>
              <NativeSelect id="p-sub" {...form.register("subcategoryId")} disabled={!subcategories.length}>
                <option value="">{t("common.none")}</option>
                {subcategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {pick(c, "name")}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField label={t("products.brand")} htmlFor="p-brand">
              <NativeSelect id="p-brand" {...form.register("brandId")}>
                <option value="">{t("common.none")}</option>
                {(brands.data?.data ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          </FormSection>

          <FormSection title={t("products.inventory")}>
            {isEdit ? (
              <div className="space-y-2 text-sm">
                <p>
                  {t("products.stockQuantity")}: <span className="font-semibold tabular">{loaded?.stockQuantity}</span>{" "}
                  <span className="text-muted-foreground">
                    ({t("products.available")}: {loaded?.availableQuantity ?? 0})
                  </span>
                </p>
                <p className="text-xs text-muted-foreground">{t("products.stockViaInventory")}</p>
                <Button type="button" variant="outline" size="sm" asChild>
                  <Link href="/inventory">
                    <Boxes /> {t("inventory.adjust")}
                  </Link>
                </Button>
              </div>
            ) : hasVariants ? (
              <p className="text-sm text-muted-foreground">{t("products.stockOnVariants")}</p>
            ) : (
              <FormField label={t("products.initialStock")} htmlFor="p-stock" error={e.stockQuantity}>
                <Input id="p-stock" type="number" min={0} {...form.register("stockQuantity")} />
              </FormField>
            )}
            <FormField label={t("products.minStockAlert")} htmlFor="p-min" error={e.minStockAlert}>
              <Input id="p-min" type="number" min={0} {...form.register("minStockAlert")} />
            </FormField>
          </FormSection>

          <FormSection title={t("products.visibility")}>
            <SwitchField control={form.control} name="isFeatured" label={t("products.featured")} />
            <SwitchField control={form.control} name="isBestSeller" label={t("products.bestSeller")} />
            <SwitchField control={form.control} name="isNewArrival" label={t("products.newArrival")} />
          </FormSection>
        </div>
      </div>
    </form>
  );
}

/**
 * Pricing summary under the price inputs. YER products: customer price, profit, margin (YER).
 * SAR products: the rate in use and the YER amounts customers will be charged, or why they can't be shown.
 */
function PricePreview({
  currency,
  exchange,
  selling,
  discount,
  effective,
  effectiveYer,
  sellingYer,
  discountYer,
  costYer,
  profitYer,
  margin,
}: {
  currency: ProductCurrency;
  exchange: ReturnType<typeof useExchangeRate>;
  selling: string;
  discount: string | undefined;
  effective: string;
  effectiveYer: string | null;
  sellingYer: string | null;
  discountYer: string | null;
  costYer: string | null;
  profitYer: string | null;
  margin: string | null;
}) {
  const { t } = useT();
  const isSar = currency !== BASE_CURRENCY;
  const lowMargin = margin !== null && Number(margin) < 20;
  const marginText = <span className={lowMargin ? "font-semibold text-destructive tabular" : "font-semibold tabular"}>{margin ?? "0.0"}%</span>;

  if (isSar && exchange.isLoading) return <p className="rounded-btn bg-muted/60 px-4 py-3 text-sm text-muted-foreground">{t("currency.loadingRate")}</p>;
  if (isSar && exchange.isError) {
    return (
      <Callout title={t("currency.loadError")}>
        <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => exchange.refetch()}>
          {t("common.retry")}
        </Button>
      </Callout>
    );
  }
  if (isSar && !exchange.rate) return <Callout title={t("currency.noRate")}>{t("currency.previewNeedsRate")}</Callout>;

  return (
    <div className="space-y-2 rounded-btn bg-muted/60 px-4 py-3 text-sm" aria-live="polite">
      {isSar && exchange.rate && (
        <p className="text-xs">
          <RateLine rate={exchange.rate} updatedAt={exchange.updatedAt} />
        </p>
      )}
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <span>
          {isSar ? t("currency.customersPay") : t("products.effectivePrice")}: <MoneyText value={effectiveYer ?? "0"} className="font-semibold" />
          {isSar && effective && (
            <span className="text-xs text-muted-foreground">
              {" "}
              (<MoneyText value={effective} currency={currency} />)
            </span>
          )}
        </span>
        <span>
          {t("products.profit")}: <MoneyText value={profitYer ?? "0"} className="font-semibold" signed />
        </span>
        <span>
          {t("products.profitMargin")}: {marginText}
        </span>
      </div>
      {isSar && selling && (
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
          <span>
            {t("products.sellingPrice")}: <MoneyText value={sellingYer ?? "0"} />
          </span>
          {discount && (
            <span>
              {t("products.discountPrice")}: <MoneyText value={discountYer ?? "0"} />
            </span>
          )}
          <span>
            {t("products.purchasePrice")}: <MoneyText value={costYer ?? "0"} />
          </span>
        </div>
      )}
    </div>
  );
}
