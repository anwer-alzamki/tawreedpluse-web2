"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { productsService } from "@/services/catalog.service";
import { inventoryService } from "@/services/inventory.service";
import { ADJUSTMENT_TYPES, adjustmentDelta, adjustmentSchema, type AdjustmentValues } from "@/schemas/inventory.schema";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField, FormGrid } from "@/components/shared/form";
import { LoadingState } from "@/components/shared/states";
import { ProductPicker, type PickedProduct } from "./product-picker";

const EMPTY: AdjustmentValues = { productId: "", variantId: "", type: "ADDITION", quantity: 0, reason: "", notes: "" };

export function AdjustStockDialog({
  open,
  onOpenChange,
  initial,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Pre-select a product (and optionally a variant) */
  initial?: { product: PickedProduct; variantId?: string } | null;
}) {
  const { t, pick } = useT();
  const [product, setProduct] = useState<PickedProduct | null>(null);
  const form = useForm<AdjustmentValues>({ resolver: zodResolver(adjustmentSchema), defaultValues: EMPTY });

  useEffect(() => {
    if (!open) return;
    setProduct(initial?.product ?? null);
    form.reset({ ...EMPTY, productId: initial?.product.id ?? "", variantId: initial?.variantId ?? "" });
  }, [open, initial, form]);

  const detail = useQuery({
    queryKey: ["product", product?.id],
    queryFn: () => productsService.get(product!.id),
    enabled: open && !!product,
  });

  const [type, quantity, variantId] = useWatch({ control: form.control, name: ["type", "quantity", "variantId"] });
  const variants = detail.data?.variants ?? [];
  const hasVariants = variants.length > 0;
  const holder = hasVariants ? variants.find((v) => v.id === variantId) : detail.data;
  const onHand = holder?.stockQuantity ?? 0;
  const reserved = holder?.reservedQuantity ?? 0;
  const qty = Number(quantity) || 0;
  const delta = holder ? adjustmentDelta(type, qty, onHand) : 0;
  const next = onHand + delta;
  const invalidNext = !!holder && (next < 0 || next < reserved);

  const save = useApiMutation(
    (v: AdjustmentValues) =>
      inventoryService.adjust({
        productId: v.productId,
        variantId: v.variantId || undefined,
        type: v.type,
        quantity: v.quantity,
        reason: v.notes ? `${v.reason} — ${v.notes}` : v.reason,
      }),
    {
      success: t("inventory.adjusted"),
      invalidate: [["inventory"], ["products"], ["product"]],
      onSuccess: () => onOpenChange(false),
    },
  );

  const submit = form.handleSubmit((v) => {
    if (hasVariants && !v.variantId) {
      form.setError("variantId", { message: t("inventory.selectVariant") });
      return;
    }
    if (delta === 0) {
      form.setError("quantity", { message: t("inventory.noChange") });
      return;
    }
    if (invalidNext) {
      form.setError("quantity", { message: next < 0 ? t("inventory.negativeStock") : t("inventory.belowReserved", { reserved }) });
      return;
    }
    save.mutate(v);
  });
  const e = form.formState.errors;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{t("inventory.adjustTitle")}</DialogTitle>
          <DialogDescription>{t("inventory.ledgerNote")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <FormField label={t("common.product")} htmlFor="adj-product" error={e.productId} required>
              <ProductPicker
                id="adj-product"
                value={product}
                invalid={!!e.productId}
                onChange={(p) => {
                  setProduct(p);
                  form.setValue("productId", p?.id ?? "", { shouldValidate: !!p });
                  form.setValue("variantId", "");
                }}
              />
            </FormField>

            {product && detail.isLoading && <LoadingState className="py-4" />}

            {hasVariants && (
              <FormField label={t("common.variant")} htmlFor="adj-variant" error={e.variantId} required>
                <NativeSelect id="adj-variant" {...form.register("variantId")} aria-invalid={!!e.variantId}>
                  <option value="">{t("inventory.selectVariant")}</option>
                  {variants.map((v) => (
                    <option key={v.id} value={v.id}>
                      {pick(v, "title")} · {v.sku} ({v.stockQuantity})
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
            )}

            <FormGrid>
              <FormField label={t("inventory.operation")} htmlFor="adj-type">
                <NativeSelect id="adj-type" {...form.register("type")}>
                  {ADJUSTMENT_TYPES.map((ty) => (
                    <option key={ty} value={ty}>
                      {t(`stockOp.${ty}`)}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              <FormField
                label={type === "ADJUSTMENT" ? t("inventory.newQuantity") : t("common.quantity")}
                htmlFor="adj-qty"
                error={e.quantity}
                hint={type === "ADJUSTMENT" ? t("inventory.adjustmentHint") : t("inventory.quantityHint")}
                required
              >
                <Input id="adj-qty" type="number" min={0} inputMode="numeric" {...form.register("quantity")} aria-invalid={!!e.quantity} />
              </FormField>
            </FormGrid>

            {holder && (
              <div className="grid grid-cols-2 gap-3 rounded-btn bg-muted/60 p-4 text-sm sm:grid-cols-4">
                <div>
                  <p className="text-xs text-muted-foreground">{t("inventory.onHand")}</p>
                  <p className="font-semibold tabular">{onHand}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{t("inventory.reserved")}</p>
                  <p className="font-semibold tabular">{reserved}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{t("inventory.change")}</p>
                  <p className={cn("font-semibold tabular", delta < 0 ? "text-destructive" : delta > 0 ? "text-success" : "")} dir="ltr">
                    {delta > 0 ? "+" : ""}
                    {delta}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{t("inventory.preview")}</p>
                  <p className={cn("flex items-center gap-1 font-semibold tabular", invalidNext && "text-destructive")} dir="ltr">
                    {onHand} <ArrowRight className="h-3.5 w-3.5" /> {next}
                  </p>
                </div>
                {invalidNext && (
                  <p className="col-span-full text-xs font-medium text-destructive" role="alert">
                    {next < 0 ? t("inventory.negativeStock") : t("inventory.belowReserved", { reserved })}
                  </p>
                )}
              </div>
            )}

            <FormField label={t("common.reason")} htmlFor="adj-reason" error={e.reason} required>
              <Input id="adj-reason" placeholder={t("inventory.reasonPlaceholder")} {...form.register("reason")} aria-invalid={!!e.reason} />
            </FormField>
            <FormField label={t("common.notes")} htmlFor="adj-notes" error={e.notes} hint={t("common.optional")}>
              <Textarea id="adj-notes" rows={2} {...form.register("notes")} />
            </FormField>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" loading={save.isPending} disabled={!holder || invalidNext}>
              {t("inventory.adjust")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
