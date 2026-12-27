"use client";

import { useEffect, useState } from "react";
import { useForm, type Control, type UseFormRegister, useFieldArray, useWatch, type FieldErrors } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { productsService } from "@/services/catalog.service";
import { variantSchema, type ProductValues, type VariantValues } from "@/schemas/catalog.schema";
import type { ProductVariant } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { Badge } from "@/components/ui/primitives";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField, FormGrid, SwitchField } from "@/components/shared/form";
import { MoneyText } from "@/components/shared/money";
import { ActiveBadge } from "@/components/shared/status-badge";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { BASE_CURRENCY, toYer, type ProductCurrency } from "@/lib/currency";
import { useExchangeRate } from "@/features/currency/currency-ui";

const TYPES = ["VOLUME", "SIZE", "COLOR"] as const;

export const emptyVariant = (sku = ""): VariantValues => ({
  sku,
  barcode: "",
  titleEn: "",
  titleAr: "",
  type: "VOLUME",
  value: "",
  additionalPrice: "0",
  stockQuantity: 0,
  isActive: true,
});

/** Create mode: variants are part of the product payload. */
export function DraftVariants({
  control,
  register,
  errors,
  baseSku,
  currency,
  rate,
}: {
  control: Control<ProductValues>;
  register: UseFormRegister<ProductValues>;
  errors: FieldErrors<ProductValues>;
  baseSku: string;
  /** Product currency: variant extra prices are entered in it. */
  currency: ProductCurrency;
  rate: string | null;
}) {
  const { t } = useT();
  const { fields, append, remove } = useFieldArray({ control, name: "variants" });
  const watched = useWatch({ control, name: "variants" });
  return (
    <div className="space-y-3">
      {fields.length === 0 && <p className="text-sm text-muted-foreground">{t("products.noVariants")}</p>}
      {fields.map((f, i) => {
        const e = errors.variants?.[i];
        return (
          <div key={f.id} className="space-y-3 rounded-btn border border-border p-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <FormField label={t("products.sku")} htmlFor={`v-${i}-sku`} error={e?.sku} required>
                <Input id={`v-${i}-sku`} dir="ltr" {...register(`variants.${i}.sku`)} />
              </FormField>
              <FormField label={t("products.variantType")} htmlFor={`v-${i}-type`}>
                <NativeSelect id={`v-${i}-type`} {...register(`variants.${i}.type`)}>
                  {TYPES.map((ty) => (
                    <option key={ty} value={ty}>
                      {t(`variantType.${ty}`)}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              <FormField label={t("products.variantValue")} htmlFor={`v-${i}-value`} error={e?.value} required>
                <Input id={`v-${i}-value`} dir="ltr" placeholder="50ml / #E98BAF / L" {...register(`variants.${i}.value`)} />
              </FormField>
              <FormField
                label={`${t("products.additionalPrice")} (${currency})`}
                htmlFor={`v-${i}-price`}
                error={e?.additionalPrice}
                hint={<YerHint amount={watched?.[i]?.additionalPrice} currency={currency} rate={rate} />}
              >
                <Input id={`v-${i}-price`} dir="ltr" inputMode="decimal" {...register(`variants.${i}.additionalPrice`)} />
              </FormField>
              <FormField label={t("products.variantTitleEn")} htmlFor={`v-${i}-tEn`} error={e?.titleEn} required>
                <Input id={`v-${i}-tEn`} {...register(`variants.${i}.titleEn`)} />
              </FormField>
              <FormField label={t("products.variantTitleAr")} htmlFor={`v-${i}-tAr`} error={e?.titleAr} required>
                <Input id={`v-${i}-tAr`} dir="rtl" {...register(`variants.${i}.titleAr`)} />
              </FormField>
              <FormField label={t("products.initialStock")} htmlFor={`v-${i}-stock`} error={e?.stockQuantity}>
                <Input id={`v-${i}-stock`} type="number" min={0} {...register(`variants.${i}.stockQuantity`)} />
              </FormField>
              <div className="flex items-end justify-end">
                <Button type="button" variant="ghost" size="sm" onClick={() => remove(i)}>
                  <Trash2 /> {t("common.remove")}
                </Button>
              </div>
            </div>
          </div>
        );
      })}
      <Button type="button" variant="outline" size="sm" onClick={() => append(emptyVariant(baseSku ? `${baseSku}-${fields.length + 1}` : ""))}>
        <Plus /> {t("products.addVariant")}
      </Button>
    </div>
  );
}

function VariantDialog({
  open,
  onOpenChange,
  productId,
  variant,
  baseSku,
  currency,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  productId: string;
  variant?: ProductVariant | null;
  baseSku: string;
  currency: ProductCurrency;
}) {
  const { t } = useT();
  const form = useForm<VariantValues>({ resolver: zodResolver(variantSchema) });
  const exchange = useExchangeRate(open && currency !== BASE_CURRENCY);
  const additionalPrice = useWatch({ control: form.control, name: "additionalPrice" });
  useEffect(() => {
    if (!open) return;
    form.reset(
      variant
        ? {
            sku: variant.sku,
            barcode: variant.barcode ?? "",
            titleEn: variant.titleEn,
            titleAr: variant.titleAr,
            type: variant.type,
            value: variant.value,
            additionalPrice: variant.additionalPrice,
            stockQuantity: variant.stockQuantity,
            isActive: variant.isActive,
          }
        : emptyVariant(`${baseSku}-`),
    );
  }, [open, variant, baseSku, form]);

  const save = useApiMutation(
    (v: VariantValues) => {
      const body = {
        sku: v.sku,
        barcode: v.barcode || undefined,
        titleEn: v.titleEn,
        titleAr: v.titleAr,
        type: v.type,
        value: v.value,
        additionalPrice: v.additionalPrice,
        isActive: v.isActive,
      };
      return variant ? productsService.updateVariant(productId, variant.id, body) : productsService.addVariant(productId, { ...body, stockQuantity: v.stockQuantity });
    },
    { success: t("common.saved"), invalidate: [["product", productId], ["products"]], onSuccess: () => onOpenChange(false) },
  );
  const e = form.formState.errors;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{variant ? t("common.edit") : t("products.addVariant")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <FormGrid>
              <FormField label={t("products.sku")} htmlFor="vd-sku" error={e.sku} required>
                <Input id="vd-sku" dir="ltr" {...form.register("sku")} />
              </FormField>
              <FormField label={t("products.barcode")} htmlFor="vd-bar">
                <Input id="vd-bar" dir="ltr" {...form.register("barcode")} />
              </FormField>
              <FormField label={t("products.variantTitleEn")} htmlFor="vd-tEn" error={e.titleEn} required>
                <Input id="vd-tEn" {...form.register("titleEn")} />
              </FormField>
              <FormField label={t("products.variantTitleAr")} htmlFor="vd-tAr" error={e.titleAr} required>
                <Input id="vd-tAr" dir="rtl" {...form.register("titleAr")} />
              </FormField>
              <FormField label={t("products.variantType")} htmlFor="vd-type">
                <NativeSelect id="vd-type" {...form.register("type")}>
                  {TYPES.map((ty) => (
                    <option key={ty} value={ty}>
                      {t(`variantType.${ty}`)}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              <FormField label={t("products.variantValue")} htmlFor="vd-value" error={e.value} required>
                <Input id="vd-value" dir="ltr" {...form.register("value")} />
              </FormField>
              <FormField
                label={`${t("products.additionalPrice")} (${currency})`}
                htmlFor="vd-price"
                error={e.additionalPrice}
                hint={<YerHint amount={additionalPrice} currency={currency} rate={exchange.rate} loading={exchange.isLoading} />}
              >
                <Input id="vd-price" dir="ltr" inputMode="decimal" {...form.register("additionalPrice")} />
              </FormField>
              {!variant && (
                <FormField label={t("products.initialStock")} htmlFor="vd-stock" error={e.stockQuantity}>
                  <Input id="vd-stock" type="number" min={0} {...form.register("stockQuantity")} />
                </FormField>
              )}
            </FormGrid>
            {variant && <p className="text-xs text-muted-foreground">{t("products.stockViaInventory")}</p>}
            <SwitchField control={form.control} name="isActive" label={t("common.active")} />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" loading={save.isPending}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Edit / detail mode: variants are persisted through the variant endpoints. */
export function VariantsManager({
  productId,
  variants,
  baseSku,
  currency,
  readOnly,
}: {
  productId: string;
  variants: ProductVariant[];
  baseSku: string;
  /** Product currency (variant extra prices are stored in it). */
  currency: ProductCurrency;
  readOnly?: boolean;
}) {
  const { t, pick } = useT();
  const [dialog, setDialog] = useState<{ open: boolean; variant?: ProductVariant | null }>({ open: false });
  const confirm = useConfirm();
  const remove = useApiMutation((id: string) => productsService.deleteVariant(productId, id), {
    success: t("common.deleted"),
    invalidate: [["product", productId], ["products"]],
  });

  return (
    <div className="space-y-3">
      {variants.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("products.noVariants")}</p>
      ) : (
        <div className="overflow-hidden rounded-btn border border-border">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t("common.variant")}</TableHead>
                <TableHead>{t("products.sku")}</TableHead>
                <TableHead>{t("products.additionalPrice")}</TableHead>
                <TableHead>{t("currency.customersPay")}</TableHead>
                <TableHead>{t("products.available")}</TableHead>
                <TableHead>{t("common.status")}</TableHead>
                {!readOnly && <TableHead />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {variants.map((v) => (
                <TableRow key={v.id}>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      {v.type === "COLOR" && /^#[0-9a-f]{3,8}$/i.test(v.value) && (
                        <span className="h-4 w-4 rounded-full border border-border" style={{ background: v.value }} aria-hidden />
                      )}
                      <span className="font-medium">{pick(v, "title")}</span>
                      <Badge variant="muted">{t(`variantType.${v.type}`)}</Badge>
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-xs" dir="ltr">
                    {v.sku}
                  </TableCell>
                  <TableCell>
                    <MoneyText value={v.additionalPrice} currency={currency} />
                    {currency !== BASE_CURRENCY && v.additionalPriceYER && (
                      <MoneyText value={v.additionalPriceYER} className="block text-xs text-muted-foreground" />
                    )}
                  </TableCell>
                  <TableCell>
                    {v.price ? <MoneyText value={v.price} className="font-medium" /> : <span className="text-xs text-muted-foreground">{t("currency.unpriced")}</span>}
                  </TableCell>
                  <TableCell className="tabular">
                    {v.availableQuantity ?? v.stockQuantity - v.reservedQuantity} <span className="text-muted-foreground">/ {v.stockQuantity}</span>
                  </TableCell>
                  <TableCell>
                    <ActiveBadge active={v.isActive} />
                  </TableCell>
                  {!readOnly && (
                    <TableCell className="text-end">
                      <Button type="button" variant="ghost" size="icon-sm" onClick={() => setDialog({ open: true, variant: v })} aria-label={t("common.edit")}>
                        <Pencil />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => confirm.ask({ action: () => remove.mutateAsync(v.id), confirmLabel: t("common.delete") })}
                        aria-label={t("common.delete")}
                      >
                        <Trash2 />
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {!readOnly && (
        <Button type="button" variant="outline" size="sm" onClick={() => setDialog({ open: true, variant: null })}>
          <Plus /> {t("products.addVariant")}
        </Button>
      )}
      <VariantDialog
        open={dialog.open}
        onOpenChange={(open) => setDialog((d) => ({ ...d, open }))}
        productId={productId}
        variant={dialog.variant}
        baseSku={baseSku}
        currency={currency}
      />
      {confirm.dialog}
    </div>
  );
}

/** "≈ 280.00 YER" under a SAR surcharge input (nothing for YER, a notice when no rate is set). */
function YerHint({ amount, currency, rate, loading }: { amount: string | undefined; currency: ProductCurrency; rate: string | null; loading?: boolean }) {
  const { t } = useT();
  if (currency === BASE_CURRENCY) return null;
  if (loading) return <>{t("currency.loadingRate")}</>;
  if (!rate) return <span className="text-[rgb(var(--warning))]">{t("currency.needsRate")}</span>;
  const yer = toYer(amount || "0", currency, rate);
  return yer ? (
    <>
      {t("currency.yerEquivalent")}: <MoneyText value={yer} />
    </>
  ) : null;
}
