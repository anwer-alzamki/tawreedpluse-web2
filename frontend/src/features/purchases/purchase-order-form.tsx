"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ClipboardList, Info, Trash2 } from "lucide-react";
import { useT } from "@/lib/i18n";
import { toDateInput } from "@/lib/format";
import { toNumber } from "@/lib/utils";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { purchaseOrdersService, suppliersService, type PurchaseOrderDetail, type PurchaseOrderInput } from "@/services/purchasing.service";
import { purchaseOrderSchema, type PurchaseOrderValues } from "@/schemas/purchasing.schema";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { FormField, FormGrid, FormSection } from "@/components/shared/form";
import { MoneyText } from "@/components/shared/money";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/shared/states";
import { ProductPicker, VariantSelect } from "./product-picker";

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function PurchaseOrderForm({ po, defaultSupplierId }: { po?: PurchaseOrderDetail; defaultSupplierId?: string }) {
  const { t, pick } = useT();
  const router = useRouter();
  const suppliers = useQuery({
    queryKey: ["suppliers", "options", "active"],
    queryFn: () => suppliersService.list({ limit: 100, isActive: true, sortBy: "name", sortOrder: "asc" }),
  });

  const form = useForm<PurchaseOrderValues>({
    resolver: zodResolver(purchaseOrderSchema),
    defaultValues: {
      supplierId: po?.supplierId ?? defaultSupplierId ?? "",
      expectedDelivery: toDateInput(po?.expectedDelivery),
      notes: po?.notes ?? "",
      shippingCost: po ? String(po.shippingCost) : "0",
      taxAmount: po ? String(po.taxAmount) : "0",
      items:
        po?.items.map((i) => ({
          productId: i.productId,
          variantId: i.variantId ?? undefined,
          hasVariants: !!i.variantId,
          label: i.product ? pick(i.product, "name") : i.productId,
          sku: i.variant?.sku ?? i.product?.sku ?? "",
          quantityOrdered: i.quantityOrdered,
          unitCost: String(i.unitCost),
        })) ?? [],
    },
  });
  const items = useFieldArray({ control: form.control, name: "items" });
  const watched = useWatch({ control: form.control, name: ["items", "shippingCost", "taxAmount"] });
  const [lines, shipping, tax] = watched;

  const totals = useMemo(() => {
    const subtotal = round2((lines ?? []).reduce((s, l) => s + toNumber(l?.unitCost) * toNumber(l?.quantityOrdered), 0));
    return { subtotal, total: round2(subtotal + toNumber(shipping) + toNumber(tax)) };
  }, [lines, shipping, tax]);

  const save = useApiMutation(
    (v: PurchaseOrderValues) => {
      const body: PurchaseOrderInput = {
        supplierId: v.supplierId,
        expectedDelivery: v.expectedDelivery ? new Date(`${v.expectedDelivery}T12:00:00`).toISOString() : undefined,
        notes: v.notes?.trim() || undefined,
        shippingCost: v.shippingCost || "0",
        taxAmount: v.taxAmount || "0",
        items: v.items.map((i) => ({
          productId: i.productId,
          variantId: i.variantId || undefined,
          quantityOrdered: Number(i.quantityOrdered),
          unitCost: i.unitCost,
        })),
      };
      return po ? purchaseOrdersService.update(po.id, body) : purchaseOrdersService.create(body);
    },
    {
      success: po ? t("common.saved") : t("common.created"),
      invalidate: [["purchase-orders"], ["suppliers"]],
      onSuccess: (res) => router.push(`/purchase-orders/${res.id}`),
    },
  );

  const e = form.formState.errors;
  const supplierOptions = suppliers.data?.data ?? [];
  // keep the current supplier selectable when editing even if it is now inactive
  const currentSupplier = po?.supplier && !supplierOptions.some((s) => s.id === po.supplierId) ? po.supplier : null;

  return (
    <form onSubmit={form.handleSubmit((v) => save.mutate(v))} noValidate>
      <PageHeader
        backHref={po ? `/purchase-orders/${po.id}` : "/purchase-orders"}
        title={po ? `${t("purchases.edit")} · ${po.poNumber}` : t("purchases.new")}
        description={t("purchases.subtitle")}
        actions={
          <>
            <Button type="button" variant="outline" onClick={() => router.back()}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" loading={save.isPending}>
              {t("common.save")}
            </Button>
          </>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-6">
          <FormSection title={t("common.details")}>
            <FormGrid>
              <FormField label={t("purchases.supplier")} htmlFor="po-supplier" error={e.supplierId} required>
                <NativeSelect id="po-supplier" {...form.register("supplierId")} aria-invalid={!!e.supplierId}>
                  <option value="">{suppliers.isLoading ? t("common.loading") : t("purchases.selectSupplier")}</option>
                  {currentSupplier && <option value={currentSupplier.id}>{currentSupplier.name}</option>}
                  {supplierOptions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {s.companyName ? ` — ${s.companyName}` : ""}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              <FormField label={t("purchases.expectedDelivery")} htmlFor="po-delivery" hint={t("common.optional")}>
                <Input id="po-delivery" type="date" {...form.register("expectedDelivery")} />
              </FormField>
            </FormGrid>
            <FormField label={t("common.notes")} htmlFor="po-notes" error={e.notes}>
              <Textarea id="po-notes" rows={2} {...form.register("notes")} />
            </FormField>
          </FormSection>

          <Card className="overflow-hidden">
            <CardHeader className="flex-row items-center justify-between gap-3 space-y-0 border-b border-border pb-4">
              <CardTitle>{t("purchases.items")}</CardTitle>
              <ProductPicker
                onPick={(p) => {
                  const hasVariants = (p.variantCount ?? 0) > 0;
                  if (!hasVariants && form.getValues("items").some((l) => l.productId === p.id)) return;
                  items.append({
                    productId: p.id,
                    variantId: undefined,
                    hasVariants,
                    label: pick(p, "name"),
                    sku: p.sku,
                    quantityOrdered: 1,
                    unitCost: String(p.purchasePriceYER ?? "0"), // PO costs are YER; never prefill a SAR amount
                  });
                }}
              />
            </CardHeader>
            {items.fields.length === 0 ? (
              <EmptyState
                icon={ClipboardList}
                title={t("purchases.noItems")}
                description={typeof e.items?.message === "string" ? e.items.message : undefined}
              />
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="min-w-[220px]">{t("common.product")}</TableHead>
                      <TableHead className="w-[110px]">{t("common.quantity")}</TableHead>
                      <TableHead className="w-[140px]">{t("purchases.unitCost")}</TableHead>
                      <TableHead className="w-[130px]">{t("common.total")}</TableHead>
                      <TableHead className="w-[50px]" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.fields.map((field, index) => {
                      const line = lines?.[index];
                      const le = e.items?.[index];
                      return (
                        <TableRow key={field.id} className="hover:bg-transparent">
                          <TableCell className="align-top">
                            <p className="font-medium">{field.label}</p>
                            <p className="mb-1.5 text-xs text-muted-foreground" dir="ltr">
                              {field.sku}
                            </p>
                            {field.hasVariants && (
                              <VariantSelect
                                id={`po-v-${index}`}
                                productId={field.productId}
                                value={line?.variantId}
                                invalid={!!le?.variantId}
                                onChange={(v) => form.setValue(`items.${index}.variantId`, v, { shouldValidate: form.formState.isSubmitted })}
                              />
                            )}
                            {(le?.variantId || le?.productId) && (
                              <p className="mt-1 text-xs font-medium text-destructive" role="alert">
                                {le?.productId ? t("purchases.duplicateLine") : t("purchases.selectVariant")}
                              </p>
                            )}
                          </TableCell>
                          <TableCell className="align-top">
                            <Input
                              type="number"
                              min={1}
                              step={1}
                              className="h-9"
                              aria-label={t("common.quantity")}
                              aria-invalid={!!le?.quantityOrdered}
                              {...form.register(`items.${index}.quantityOrdered`)}
                            />
                          </TableCell>
                          <TableCell className="align-top">
                            <Input
                              dir="ltr"
                              inputMode="decimal"
                              className="h-9"
                              aria-label={t("purchases.unitCost")}
                              aria-invalid={!!le?.unitCost}
                              {...form.register(`items.${index}.unitCost`)}
                            />
                            {le?.unitCost && <p className="mt-1 text-xs text-destructive">{le.unitCost.message}</p>}
                          </TableCell>
                          <TableCell className="align-top pt-5">
                            <MoneyText value={toNumber(line?.unitCost) * toNumber(line?.quantityOrdered)} />
                          </TableCell>
                          <TableCell className="align-top">
                            <Button type="button" variant="ghost" size="icon-sm" aria-label={t("purchases.removeItem")} onClick={() => items.remove(index)}>
                              <Trash2 className="text-destructive" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="xl:sticky xl:top-24">
            <CardHeader>
              <CardTitle>{t("common.summary")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <FormField label={t("purchases.shippingCost")} htmlFor="po-ship" error={e.shippingCost}>
                <Input id="po-ship" dir="ltr" inputMode="decimal" {...form.register("shippingCost")} />
              </FormField>
              <FormField label={t("purchases.taxAmount")} htmlFor="po-tax" error={e.taxAmount}>
                <Input id="po-tax" dir="ltr" inputMode="decimal" {...form.register("taxAmount")} />
              </FormField>
              <dl className="space-y-2 border-t border-border pt-4 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">{t("purchases.subtotal")}</dt>
                  <dd>
                    <MoneyText value={totals.subtotal} />
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">{t("purchases.shippingCost")}</dt>
                  <dd>
                    <MoneyText value={toNumber(shipping)} />
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">{t("purchases.taxAmount")}</dt>
                  <dd>
                    <MoneyText value={toNumber(tax)} />
                  </dd>
                </div>
                <div className="flex justify-between gap-2 border-t border-border pt-2 text-base font-semibold">
                  <dt>{t("purchases.total")}</dt>
                  <dd>
                    <MoneyText value={totals.total} />
                  </dd>
                </div>
              </dl>
              <p className="flex gap-2 rounded-btn bg-accent/60 p-3 text-xs text-muted-foreground">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                {t("purchases.costHint")}
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </form>
  );
}

export function PurchaseOrderFormView({ id, defaultSupplierId }: { id?: string; defaultSupplierId?: string }) {
  const { t } = useT();
  const query = useQuery({ queryKey: ["purchase-orders", "detail", id], queryFn: () => purchaseOrdersService.get(id!), enabled: !!id });

  if (!id) return <PurchaseOrderForm defaultSupplierId={defaultSupplierId} />;
  if (query.isLoading) return <PageSkeleton />;
  if (query.isError || !query.data) {
    return (
      <>
        <PageHeader backHref="/purchase-orders" title={t("purchases.edit")} />
        <Card>
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        </Card>
      </>
    );
  }
  if (query.data.status !== "DRAFT") {
    return (
      <>
        <PageHeader backHref={`/purchase-orders/${id}`} title={`${t("purchases.edit")} · ${query.data.poNumber}`} />
        <Card>
          <EmptyState
            icon={Info}
            title={t("purchases.draftOnly")}
            action={
              <Button asChild variant="outline">
                <Link href={`/purchase-orders/${id}`}>{t("common.back")}</Link>
              </Button>
            }
          />
        </Card>
      </>
    );
  }
  return <PurchaseOrderForm po={query.data} />;
}
