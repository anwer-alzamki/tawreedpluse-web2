"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { toast } from "sonner";
import { AlertTriangle, Boxes, Coins, Download, FileSpreadsheet, History, Lock, Package, PackageX, SlidersHorizontal, Tags } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { errorMessage } from "@/lib/api-client";
import { useListParams } from "@/hooks/use-list-params";
import { usePermission } from "@/hooks/use-permission";
import { brandsService, categoriesService } from "@/services/catalog.service";
import { inventoryService, type StockRow } from "@/services/inventory.service";
import type { StockMovement, StockOperationType } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { Tabs, TabsContent, TabsList, TabsTrigger, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/menus";
import { MediaImage } from "@/components/shared/media-image";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, FilterSelect } from "@/components/shared/data-table";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { MoneyText } from "@/components/shared/money";
import { DateRangePicker, rangeToQuery, type DateRange } from "@/components/shared/date-range-picker";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { flattenCategories } from "@/features/products/products-view";
import { AdjustStockDialog } from "./adjust-dialog";
import { ProductPicker, type PickedProduct } from "./product-picker";

const OPERATIONS: StockOperationType[] = [
  "INITIAL_STOCK",
  "PURCHASE_RECEIPT",
  "SALE_DEDUCTION",
  "CANCELLATION_RESTOCK",
  "RETURN_RESTOCK",
  "ADDITION",
  "DEDUCTION",
  "ADJUSTMENT",
  "DAMAGED",
  "EXPIRED",
];

type AdjustTarget = { product: PickedProduct; variantId?: string } | null;

function ProductCell({ row }: { row: StockRow }) {
  const { pick } = useT();
  return (
    <Link href={`/products/${row.id}`} className="flex min-w-[200px] items-center gap-3" onClick={(e) => e.stopPropagation()}>
      <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-btn border border-border bg-muted">
        <MediaImage src={row.image} alt="" className="h-full w-full object-cover" fallback={<Package className="h-4 w-4 text-muted-foreground" />} />
      </span>
      <span className="min-w-0">
        <span className="line-clamp-1 font-medium hover:text-primary">{pick(row, "name")}</span>
        <span className="block font-mono text-xs text-muted-foreground" dir="ltr">
          {row.sku}
        </span>
      </span>
    </Link>
  );
}

function useStockColumns(onAdjust: (target: AdjustTarget) => void, compact = false) {
  const { t, pick } = useT();
  const f = useFormat();
  const can = usePermission();
  return useMemo<ColumnDef<StockRow, unknown>[]>(() => {
    const cols: ColumnDef<StockRow, unknown>[] = [
      { accessorKey: "nameEn", header: t("common.product"), cell: ({ row }) => <ProductCell row={row.original} /> },
      { id: "category", header: t("products.category"), enableSorting: false, cell: ({ row }) => pick(row.original.category, "name") || "—" },
      {
        accessorKey: "stockQuantity",
        header: t("inventory.onHand"),
        cell: ({ row }) => (
          <div>
            <span className="font-medium tabular">{f.number(row.original.stockQuantity)}</span>
            {row.original.variants.length > 0 && (
              <span className="block text-xs text-muted-foreground">{t("inventory.variantCount", { count: row.original.variants.length })}</span>
            )}
          </div>
        ),
      },
      { id: "reserved", header: t("inventory.reserved"), enableSorting: false, cell: ({ row }) => <span className="tabular">{f.number(row.original.reservedQuantity)}</span> },
      {
        id: "available",
        header: t("inventory.available"),
        enableSorting: false,
        cell: ({ row }) => <span className="font-semibold tabular">{f.number(row.original.availableQuantity)}</span>,
      },
      { id: "min", header: t("inventory.minAlert"), enableSorting: false, cell: ({ row }) => <span className="tabular text-muted-foreground">{row.original.minStockAlert}</span> },
    ];
    if (!compact) {
      cols.push({ id: "value", header: t("inventory.stockValue"), enableSorting: false, cell: ({ row }) => <MoneyText value={row.original.stockValue} /> });
    }
    cols.push({ id: "status", header: t("common.status"), enableSorting: false, cell: ({ row }) => <StatusBadge status={row.original.stockStatus} /> });
    if (can("inventory:update")) {
      cols.push({
        id: "actions",
        header: "",
        enableHiding: false,
        cell: ({ row }) => (
          <Button
            size="sm"
            variant="outline"
            onClick={(e) => {
              e.stopPropagation();
              onAdjust({ product: { id: row.original.id, sku: row.original.sku, nameEn: row.original.nameEn, nameAr: row.original.nameAr } });
            }}
          >
            <SlidersHorizontal /> <span className="hidden sm:inline">{t("inventory.adjust")}</span>
          </Button>
        ),
      });
    }
    return cols;
  }, [t, pick, f, can, onAdjust, compact]);
}

function StockTab({ onAdjust }: { onAdjust: (target: AdjustTarget) => void }) {
  const { t, pick } = useT();
  const can = usePermission();
  const list = useListParams();
  const query = useQuery({ queryKey: ["inventory", "stock", list.query], queryFn: () => inventoryService.stock(list.query), placeholderData: keepPreviousData });
  const categories = useQuery({ queryKey: ["categories", "tree"], queryFn: () => categoriesService.tree() });
  const brands = useQuery({ queryKey: ["brands", "all"], queryFn: () => brandsService.list({ limit: 100 }) });
  const columns = useStockColumns(onAdjust);
  const categoryOptions = useMemo(() => flattenCategories(categories.data ?? [], (c) => pick(c, "name")), [categories.data, pick]);
  const doExport = (format: "csv" | "xlsx") => inventoryService.export(list.query, format).catch((e) => toast.error(errorMessage(e)));

  return (
    <DataTable
      columns={columns}
      data={query.data?.data}
      meta={query.data?.meta}
      isLoading={query.isLoading}
      isError={query.isError}
      error={query.error}
      onRetry={() => query.refetch()}
      page={list.page}
      onPageChange={list.setPage}
      limit={list.limit}
      onLimitChange={list.setLimit}
      sorting={list.sorting}
      onSortingChange={list.setSorting}
      search={list.search}
      onSearchChange={list.setSearch}
      searchPlaceholder={`${t("common.name")}, SKU, barcode…`}
      activeFilterCount={list.activeFilterCount}
      onResetFilters={list.resetFilters}
      emptyTitle={t("inventory.emptyStock")}
      filters={
        <>
          <FilterSelect label={t("products.category")} value={list.filters.categoryId} onChange={(v) => list.setFilter("categoryId", v)} options={categoryOptions} />
          <FilterSelect
            label={t("products.brand")}
            value={list.filters.brandId}
            onChange={(v) => list.setFilter("brandId", v)}
            options={(brands.data?.data ?? []).map((b) => ({ value: b.id, label: b.name }))}
          />
          <FilterSelect
            label={t("products.stockFilter")}
            value={list.filters.stock}
            onChange={(v) => list.setFilter("stock", v)}
            options={[
              { value: "in", label: t("inventory.healthy") },
              { value: "low", label: t("inventory.lowStock") },
              { value: "out", label: t("inventory.outOfStock") },
            ]}
          />
        </>
      }
      toolbarActions={
        can("inventory:export") && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                <Download /> {t("common.export")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void doExport("xlsx")}>
                <FileSpreadsheet /> {t("common.exportXlsx")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void doExport("csv")}>
                <Download /> {t("common.exportCsv")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      }
    />
  );
}

function AlertsTab({ onAdjust }: { onAdjust: (target: AdjustTarget) => void }) {
  const { t } = useT();
  const query = useQuery({ queryKey: ["inventory", "alerts"], queryFn: () => inventoryService.alerts() });
  const columns = useStockColumns(onAdjust, true);
  if (query.isLoading) return <LoadingState />;
  if (query.isError || !query.data) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  const { lowStock, outOfStock } = query.data;
  if (!lowStock.length && !outOfStock.length) return <Card><EmptyState icon={Boxes} title={t("inventory.noAlerts")} /></Card>;
  return (
    <div className="space-y-6">
      {[
        { key: "out", title: t("inventory.outOfStock"), rows: outOfStock, icon: PackageX, tone: "destructive" as const },
        { key: "low", title: t("inventory.lowStock"), rows: lowStock, icon: AlertTriangle, tone: "warning" as const },
      ].map((s) => (
        <Card key={s.key} className="overflow-hidden">
          <CardHeader className="flex-row items-center gap-2 space-y-0">
            <s.icon className={s.tone === "destructive" ? "h-5 w-5 text-destructive" : "h-5 w-5 text-[rgb(var(--warning))]"} />
            <CardTitle>{s.title}</CardTitle>
            <Badge variant={s.tone} className="ms-auto">
              {s.rows.length}
            </Badge>
          </CardHeader>
          {s.rows.length ? <DataTable bare columns={columns} data={s.rows} /> : <CardContent className="text-sm text-muted-foreground">{t("common.noData")}</CardContent>}
        </Card>
      ))}
    </div>
  );
}

function MovementsTab() {
  const { t, pick } = useT();
  const f = useFormat();
  const list = useListParams();
  const [range, setRange] = useState<DateRange>({});
  const [product, setProduct] = useState<PickedProduct | null>(null);
  const params = { ...list.query, ...rangeToQuery(range), productId: product?.id };
  const query = useQuery({ queryKey: ["inventory", "movements", params], queryFn: () => inventoryService.movements(params), placeholderData: keepPreviousData });

  const columns = useMemo<ColumnDef<StockMovement, unknown>[]>(
    () => [
      { accessorKey: "createdAt", header: t("common.date"), enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap">{f.dateTime(row.original.createdAt)}</span> },
      {
        id: "product",
        header: t("common.product"),
        cell: ({ row }) => (
          <div className="min-w-[180px]">
            <Link href={`/products/${row.original.productId}`} className="line-clamp-1 font-medium hover:text-primary">
              {pick(row.original.product, "name")}
            </Link>
            <span className="block font-mono text-xs text-muted-foreground" dir="ltr">
              {row.original.variant?.sku ?? row.original.product?.sku}
            </span>
            {row.original.variant && <span className="block text-xs text-muted-foreground">{pick(row.original.variant, "title")}</span>}
          </div>
        ),
      },
      { accessorKey: "operationType", header: t("inventory.operation"), cell: ({ row }) => <Badge variant="muted">{t(`stockOp.${row.original.operationType}`)}</Badge> },
      {
        id: "change",
        header: t("inventory.change"),
        cell: ({ row }) => (
          <span className={row.original.quantity < 0 ? "font-semibold text-destructive tabular" : "font-semibold text-success tabular"} dir="ltr">
            {row.original.quantity > 0 ? "+" : ""}
            {row.original.quantity}
          </span>
        ),
      },
      {
        id: "levels",
        header: `${t("inventory.previous")} → ${t("inventory.new")}`,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular" dir="ltr">
            {row.original.previousStock} → {row.original.newStock}
          </span>
        ),
      },
      {
        id: "reference",
        header: t("inventory.reference"),
        cell: ({ row }) => {
          const m = row.original;
          if (!m.referenceType) return "—";
          const href = m.referenceType === "ORDER" && m.referenceId ? `/orders/${m.referenceId}` : m.referenceType === "PURCHASE_ORDER" ? "/purchase-orders" : null;
          const label = t(`inventory.ref.${m.referenceType}`);
          return href ? (
            <Link href={href} className="text-primary hover:underline">
              {label}
            </Link>
          ) : (
            <span className="text-muted-foreground">{label}</span>
          );
        },
      },
      { accessorKey: "reason", header: t("common.reason"), cell: ({ row }) => <span className="line-clamp-2 max-w-[260px]">{row.original.reason || "—"}</span> },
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
      page={list.page}
      onPageChange={list.setPage}
      limit={list.limit}
      onLimitChange={list.setLimit}
      search={list.search}
      onSearchChange={list.setSearch}
      searchPlaceholder={`SKU, ${t("common.name")}, ${t("common.reason")}…`}
      activeFilterCount={list.activeFilterCount + (range.from || range.to ? 1 : 0) + (product ? 1 : 0)}
      onResetFilters={() => {
        list.resetFilters();
        setRange({});
        setProduct(null);
      }}
      filters={
        <>
          <FilterSelect
            label={t("inventory.operation")}
            value={list.filters.type}
            onChange={(v) => list.setFilter("type", v)}
            options={OPERATIONS.map((o) => ({ value: o, label: t(`stockOp.${o}`) }))}
          />
          <ProductPicker
            value={product}
            onChange={(p) => {
              setProduct(p);
              list.setPage(1);
            }}
            placeholder={`${t("common.product")}: ${t("common.all")}`}
            className="w-full sm:w-60"
            allowClear
          />
          <DateRangePicker
            value={range}
            onChange={(r) => {
              setRange(r);
              list.setPage(1);
            }}
          />
        </>
      }
    />
  );
}

export function InventoryView() {
  const { t } = useT();
  const f = useFormat();
  const can = usePermission();
  const summary = useQuery({ queryKey: ["inventory", "summary"], queryFn: () => inventoryService.summary() });
  const [adjust, setAdjust] = useState<{ open: boolean; initial?: AdjustTarget }>({ open: false });
  const openAdjust = useMemo(() => (initial: AdjustTarget) => setAdjust({ open: true, initial }), []);
  const s = summary.data;

  return (
    <>
      <PageHeader
        title={t("inventory.title")}
        description={t("inventory.subtitle")}
        actions={
          can("inventory:update") && (
            <Button onClick={() => openAdjust(null)}>
              <SlidersHorizontal /> {t("inventory.adjust")}
            </Button>
          )
        }
      />

      {summary.isError ? (
        <Card className="mb-6">
          <ErrorState error={summary.error} onRetry={() => summary.refetch()} />
        </Card>
      ) : (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard index={0} loading={summary.isLoading} label={t("inventory.totalSkus")} value={f.number(s?.totalProducts)} icon={Tags} />
          <StatCard
            index={1}
            loading={summary.isLoading}
            label={t("inventory.totalUnits")}
            value={f.number(s?.totalUnits)}
            icon={Boxes}
            tone="info"
            hint={
              <span className="flex items-center gap-1">
                <Lock className="h-3 w-3" /> {t("inventory.reserved")}: {f.number(s?.reservedUnits)}
              </span>
            }
          />
          <StatCard
            index={2}
            loading={summary.isLoading}
            label={t("inventory.stockValue")}
            value={<MoneyText value={s?.stockValueAtCost} compact />}
            icon={Coins}
            tone="success"
            hint={
              <>
                {t("inventory.retailValue")}: <MoneyText value={s?.stockValueAtRetail} compact />
              </>
            }
          />
          <StatCard
            index={3}
            loading={summary.isLoading}
            label={t("inventory.alerts")}
            value={f.number((s?.lowStockCount ?? 0) + (s?.outOfStockCount ?? 0))}
            icon={AlertTriangle}
            tone={(s?.outOfStockCount ?? 0) > 0 ? "destructive" : "warning"}
            hint={`${t("inventory.lowStock")}: ${f.number(s?.lowStockCount)} · ${t("inventory.outOfStock")}: ${f.number(s?.outOfStockCount)}`}
          />
        </div>
      )}

      <Tabs defaultValue="stock">
        <TabsList>
          <TabsTrigger value="stock">
            <Boxes /> {t("inventory.stock")}
          </TabsTrigger>
          <TabsTrigger value="alerts">
            <AlertTriangle /> {t("inventory.alerts")}
            {!!s && s.lowStockCount + s.outOfStockCount > 0 && (
              <Badge variant="destructive" className="px-1.5 py-0 text-[10px]">
                {s.lowStockCount + s.outOfStockCount}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="movements">
            <History /> {t("inventory.movements")}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="stock">
          <StockTab onAdjust={openAdjust} />
        </TabsContent>
        <TabsContent value="alerts">
          <AlertsTab onAdjust={openAdjust} />
        </TabsContent>
        <TabsContent value="movements">
          <MovementsTab />
        </TabsContent>
      </Tabs>

      <AdjustStockDialog open={adjust.open} onOpenChange={(open) => setAdjust((a) => ({ ...a, open }))} initial={adjust.initial} />
    </>
  );
}
