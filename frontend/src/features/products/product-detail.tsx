"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Archive, CheckCircle2, Package, Pencil, Trash2 } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { productsService } from "@/services/catalog.service";
import type { PriceHistory, Product, StockMovement } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/menus";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable } from "@/components/shared/data-table";
import { MediaImage } from "@/components/shared/media-image";
import { StatusBadge } from "@/components/shared/status-badge";
import { MoneyText } from "@/components/shared/money";
import { ErrorState, PageSkeleton } from "@/components/shared/states";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { VariantsManager } from "./product-variants";
import { BASE_CURRENCY } from "@/lib/currency";
import { Callout, CurrencyBadge, RateLine } from "@/features/currency/currency-ui";

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-0.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="text-sm font-medium">{children}</div>
    </div>
  );
}

function Gallery({ product }: { product: Product }) {
  const images = product.images ?? [];
  const [active, setActive] = useState(0);
  const current = images[active] ?? images[0];
  return (
    <div className="space-y-3">
      <div className="flex aspect-square items-center justify-center overflow-hidden rounded-card border border-border bg-muted">
        <MediaImage
          src={current?.url}
          alt={current?.altText ?? ""}
          priority
          className="h-full w-full object-cover"
          fallback={<Package className="h-12 w-12 text-muted-foreground" />}
        />
      </div>
      {images.length > 1 && (
        <div className="grid grid-cols-5 gap-2">
          {images.map((img, i) => (
            <button
              key={img.id}
              type="button"
              onClick={() => setActive(i)}
              className={`aspect-square overflow-hidden rounded-btn border ${i === active ? "border-primary ring-2 ring-primary/30" : "border-border"}`}
              aria-label={`Image ${i + 1}`}
            >
              <MediaImage src={img.url} alt="" className="h-full w-full object-cover" fallback={<Package className="h-5 w-5 text-muted-foreground" />} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function PriceHistoryTab({ productId }: { productId: string }) {
  const { t } = useT();
  const f = useFormat();
  const query = useQuery({ queryKey: ["product", productId, "price-history"], queryFn: () => productsService.priceHistory(productId) });
  const columns = useMemo<ColumnDef<PriceHistory, unknown>[]>(
    () => [
      { accessorKey: "createdAt", header: t("common.date"), cell: ({ row }) => f.dateTime(row.original.createdAt) },
      { accessorKey: "field", header: t("products.field"), cell: ({ row }) => t(`products.priceField.${row.original.field}`) },
      // Each value is shown in the currency it was entered in (a currency switch changes both).
      {
        id: "old",
        header: t("products.oldValue"),
        cell: ({ row }) => (row.original.oldValue ? <MoneyText value={row.original.oldValue} currency={row.original.oldCurrency ?? BASE_CURRENCY} /> : "—"),
      },
      {
        id: "new",
        header: t("products.newValue"),
        cell: ({ row }) =>
          row.original.newValue ? <MoneyText value={row.original.newValue} currency={row.original.newCurrency ?? BASE_CURRENCY} className="font-medium" /> : "—",
      },
      { accessorKey: "reason", header: t("common.reason"), cell: ({ row }) => row.original.reason || "—" },
      { id: "user", header: t("common.user"), cell: ({ row }) => row.original.user?.fullName ?? t("orders.system") },
    ],
    [t, f],
  );
  return (
    <DataTable
      columns={columns}
      data={query.data}
      isLoading={query.isLoading}
      isError={query.isError}
      error={query.error}
      onRetry={() => query.refetch()}
    />
  );
}

export function MovementsTable({ productId }: { productId: string }) {
  const { t, pick } = useT();
  const f = useFormat();
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const query = useQuery({
    queryKey: ["product", productId, "movements", page, limit],
    queryFn: () => productsService.stockMovements(productId, { page, limit }),
    placeholderData: keepPreviousData,
  });
  const columns = useMemo<ColumnDef<StockMovement, unknown>[]>(
    () => [
      { accessorKey: "createdAt", header: t("common.date"), cell: ({ row }) => f.dateTime(row.original.createdAt) },
      { accessorKey: "operationType", header: t("inventory.operation"), cell: ({ row }) => <Badge variant="muted">{t(`stockOp.${row.original.operationType}`)}</Badge> },
      { id: "variant", header: t("common.variant"), cell: ({ row }) => (row.original.variant ? pick(row.original.variant, "title") : "—") },
      {
        id: "change",
        header: t("inventory.change"),
        cell: ({ row }) => (
          <span className={row.original.quantity < 0 ? "font-medium text-destructive tabular" : "font-medium text-success tabular"} dir="ltr">
            {row.original.quantity > 0 ? "+" : ""}
            {row.original.quantity}
          </span>
        ),
      },
      {
        id: "levels",
        header: `${t("inventory.previous")} → ${t("inventory.new")}`,
        cell: ({ row }) => (
          <span className="tabular" dir="ltr">
            {row.original.previousStock} → {row.original.newStock}
          </span>
        ),
      },
      { accessorKey: "reason", header: t("common.reason"), cell: ({ row }) => row.original.reason || "—" },
      { id: "user", header: t("inventory.performedBy"), cell: ({ row }) => row.original.user?.fullName ?? t("orders.system") },
    ],
    [t, f, pick],
  );
  return (
    <DataTable
      columns={columns}
      data={query.data?.data}
      meta={query.data?.meta}
      isLoading={query.isLoading}
      isError={query.isError}
      error={query.error}
      onRetry={() => query.refetch()}
      page={page}
      onPageChange={setPage}
      limit={limit}
      onLimitChange={(l) => {
        setLimit(l);
        setPage(1);
      }}
    />
  );
}

export function ProductDetail({ productId }: { productId: string }) {
  const { t, pick } = useT();
  const f = useFormat();
  const can = usePermission();
  const router = useRouter();
  const confirm = useConfirm();
  const query = useQuery({ queryKey: ["product", productId], queryFn: () => productsService.get(productId) });

  const setStatus = useApiMutation((action: "activate" | "archive") => productsService.bulk([productId], action), {
    success: t("common.saved"),
    invalidate: [["product", productId], ["products"]],
  });
  const remove = useApiMutation(() => productsService.remove(productId), {
    success: t("common.deleted"),
    invalidate: [["products"]],
    onSuccess: () => router.push("/products"),
  });

  if (query.isLoading) return <PageSkeleton />;
  if (query.isError || !query.data) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  const p = query.data;
  const canInventory = can("inventory:view");

  return (
    <>
      <PageHeader
        title={pick(p, "name")}
        backHref="/products"
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono" dir="ltr">
              {p.sku}
            </span>
            <StatusBadge status={p.status} />
            {p.stockStatus && <StatusBadge status={p.stockStatus} />}
            {p.isFeatured && <Badge>{t("products.featured")}</Badge>}
            {p.isBestSeller && <Badge variant="violet">{t("products.bestSeller")}</Badge>}
            {p.isNewArrival && <Badge variant="info">{t("products.newArrival")}</Badge>}
          </span>
        }
        actions={
          <>
            {can("products:update") &&
              (p.status === "ARCHIVED" ? (
                <Button variant="outline" loading={setStatus.isPending} onClick={() => setStatus.mutate("activate")}>
                  <CheckCircle2 /> {t("products.bulkActivate")}
                </Button>
              ) : (
                <Button
                  variant="outline"
                  onClick={() =>
                    confirm.ask({ description: t("products.archiveConfirm"), confirmLabel: t("products.bulkArchive"), action: () => setStatus.mutateAsync("archive") })
                  }
                >
                  <Archive /> {t("products.bulkArchive")}
                </Button>
              ))}
            {can("products:delete") && (
              <Button
                variant="outline"
                className="text-destructive"
                onClick={() => confirm.ask({ description: t("products.deleteConfirm"), confirmLabel: t("common.delete"), action: () => remove.mutateAsync(undefined) })}
              >
                <Trash2 /> {t("common.delete")}
              </Button>
            )}
            {can("products:update") && (
              <Button asChild>
                <Link href={`/products/${p.id}/edit`}>
                  <Pencil /> {t("common.edit")}
                </Link>
              </Button>
            )}
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <Gallery product={p} />
        <div className="grid gap-6 md:grid-cols-2">
          <Card>
            <CardHeader className="flex-row items-center justify-between gap-2 space-y-0">
              <CardTitle>{t("products.pricing")}</CardTitle>
              <CurrencyBadge currency={p.currency} />
            </CardHeader>
            <CardContent className="space-y-4">
              {p.priced === false && <Callout title={t("currency.unpriced")}>{t("currency.unpricedHint")}</Callout>}
              {p.currency !== BASE_CURRENCY && p.exchangeRate && (
                <p className="text-xs">
                  <RateLine rate={p.exchangeRate} />
                </p>
              )}
              <div className="grid grid-cols-2 gap-4">
              <Info label={t("products.purchasePrice")}>
                <PriceInBoth original={p.purchasePrice} currency={p.currency} yer={p.purchasePriceYER} />
              </Info>
              <Info label={t("products.sellingPrice")}>
                <PriceInBoth original={p.sellingPrice} currency={p.currency} yer={p.sellingPriceYER} />
              </Info>
              <Info label={t("products.discountPrice")}>
                {p.discountPrice ? <PriceInBoth original={p.discountPrice} currency={p.currency} yer={p.discountPriceYER} /> : "—"}
              </Info>
              <Info label={p.currency !== BASE_CURRENCY ? t("currency.customersPay") : t("products.effectivePrice")}>
                {p.effectivePrice ? <MoneyText value={p.effectivePrice} className="font-semibold" /> : "—"}
              </Info>
              <Info label={t("products.profit")}>
                {p.profitAmount ? <MoneyText value={p.profitAmount} signed /> : "—"}
              </Info>
              <Info label={t("products.profitMargin")}>
                <span className={Number(p.profitMargin ?? 0) < 20 ? "text-destructive tabular" : "tabular"}>{f.percent(p.profitMargin)}</span>
              </Info>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t("products.inventory")}</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-4">
              <Info label={t("inventory.onHand")}>
                <span className="tabular">{f.number(p.stockQuantity)}</span>
              </Info>
              <Info label={t("products.reserved")}>
                <span className="tabular">{f.number(p.reservedQuantity)}</span>
              </Info>
              <Info label={t("products.available")}>
                <span className="tabular">{f.number(p.availableQuantity ?? p.stockQuantity - p.reservedQuantity)}</span>
              </Info>
              <Info label={t("products.minStockAlert")}>
                <span className="tabular">{p.minStockAlert}</span>
              </Info>
              <Info label={t("products.sold")}>
                <span className="tabular">{f.number(p.soldCount)}</span>
              </Info>
              <Info label={t("common.updatedAt")}>{f.date(p.updatedAt)}</Info>
            </CardContent>
          </Card>
          <Card className="md:col-span-2">
            <CardHeader>
              <CardTitle>{t("products.organization")}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Info label={t("products.category")}>{pick(p.category, "name") || "—"}</Info>
              <Info label={t("products.subcategory")}>{pick(p.subcategory, "name") || "—"}</Info>
              <Info label={t("products.brand")}>{p.brand?.name ?? "—"}</Info>
              <Info label={t("products.barcode")}>
                <span dir="ltr">{p.barcode || "—"}</span>
              </Info>
              {(p.shortDescEn || p.shortDescAr) && (
                <div className="sm:col-span-2 lg:col-span-4">
                  <Info label={t("common.summary")}>{pick(p, "shortDesc")}</Info>
                </div>
              )}
              {(p.descriptionEn || p.descriptionAr) && (
                <div className="sm:col-span-2 lg:col-span-4">
                  <Info label={t("common.details")}>
                    <p className="whitespace-pre-line font-normal text-muted-foreground">{pick(p, "description")}</p>
                  </Info>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <Tabs defaultValue="variants" className="mt-6">
        <TabsList>
          <TabsTrigger value="variants">
            {t("products.variants")} ({p.variants?.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="prices">{t("products.priceHistory")}</TabsTrigger>
          {canInventory && <TabsTrigger value="movements">{t("products.stockMovements")}</TabsTrigger>}
        </TabsList>
        <TabsContent value="variants">
          <Card className="p-4">
            <VariantsManager productId={p.id} variants={p.variants ?? []} baseSku={p.sku} currency={p.currency} readOnly={!can("products:update")} />
          </Card>
        </TabsContent>
        <TabsContent value="prices">
          <PriceHistoryTab productId={p.id} />
        </TabsContent>
        {canInventory && (
          <TabsContent value="movements">
            <MovementsTable productId={p.id} />
          </TabsContent>
        )}
      </Tabs>
      {confirm.dialog}
    </>
  );
}

/** Price as entered, with its YER value underneath for SAR products. */
function PriceInBoth({ original, currency, yer }: { original: string; currency: string; yer?: string | null }) {
  if (currency === BASE_CURRENCY) return <MoneyText value={original} />;
  return (
    <span className="block">
      <MoneyText value={original} currency={currency} />
      <span className="block text-xs text-muted-foreground">{yer ? <MoneyText value={yer} /> : "—"}</span>
    </span>
  );
}
