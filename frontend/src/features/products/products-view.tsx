"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { toast } from "sonner";
import { MediaImage } from "@/components/shared/media-image";
import {
  Archive,
  CheckCircle2,
  Download,
  Eye,
  FileEdit,
  FileSpreadsheet,
  MoreHorizontal,
  Package,
  Pencil,
  Plus,
  Star,
  StarOff,
  Trash2,
  Upload,
} from "lucide-react";
import { useT } from "@/lib/i18n";
import { errorMessage } from "@/lib/api-client";
import { useListParams } from "@/hooks/use-list-params";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { brandsService, categoriesService, productsService, type BulkAction, type ImportResult } from "@/services/catalog.service";
import type { Category, Product } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/primitives";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menus";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, FilterSelect } from "@/components/shared/data-table";
import { StatusBadge } from "@/components/shared/status-badge";
import { MoneyText } from "@/components/shared/money";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { CategoryCards } from "./category-cards";
import { ProductPriceCell } from "@/features/currency/currency-ui";

export function flattenCategories(nodes: Category[], pick: (c: Category) => string, depth = 0, out: Array<{ value: string; label: string; parentId?: string | null }> = []) {
  for (const n of nodes) {
    out.push({ value: n.id, label: `${"— ".repeat(depth)}${pick(n)}`, parentId: n.parentId });
    if (n.children?.length) flattenCategories(n.children, pick, depth + 1, out);
  }
  return out;
}

function ImportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useT();
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const run = useApiMutation((f: File) => productsService.import(f), {
    invalidate: [["products"]],
    onSuccess: (r) => {
      setResult(r);
      toast.success(t("products.importResult", { created: r.created, updated: r.updated, failed: r.failed.length }));
    },
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) {
          setFile(null);
          setResult(null);
        }
      }}
    >
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{t("products.importTitle")}</DialogTitle>
          <DialogDescription>{t("products.importBody")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => productsService.template("xlsx").catch((e) => toast.error(errorMessage(e)))}>
              <FileSpreadsheet /> {t("common.downloadTemplate")} (XLSX)
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => productsService.template("csv").catch((e) => toast.error(errorMessage(e)))}>
              <Download /> CSV
            </Button>
          </div>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="flex w-full flex-col items-center justify-center gap-2 rounded-card border-2 border-dashed border-border bg-muted/40 p-8 text-sm text-muted-foreground transition-colors hover:border-primary hover:bg-accent/40"
          >
            <Upload className="h-6 w-6 text-primary" />
            {file ? <span className="font-medium text-foreground">{file.name}</span> : t("common.chooseFile")}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="sr-only"
            aria-label={t("common.chooseFile")}
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setResult(null);
            }}
          />
          {result && (
            <div className="space-y-2 rounded-btn border border-border p-3 text-sm">
              <div className="flex flex-wrap gap-2">
                <Badge variant="success">+{result.created}</Badge>
                <Badge variant="info">↻ {result.updated}</Badge>
                <Badge variant={result.failed.length ? "destructive" : "muted"}>✕ {result.failed.length}</Badge>
              </div>
              {result.failed.length > 0 && (
                <ul className="max-h-48 space-y-1 overflow-y-auto text-xs scrollbar-thin">
                  {result.failed.map((f) => (
                    <li key={`${f.row}-${f.sku}`} className="text-destructive">
                      Row {f.row}
                      {f.sku ? ` (${f.sku})` : ""}: {f.error}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.close")}
          </Button>
          <Button type="button" disabled={!file} loading={run.isPending} onClick={() => file && run.mutate(file)}>
            <Upload /> {t("common.import")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ProductsView() {
  const { t, pick } = useT();
  const can = usePermission();
  const router = useRouter();
  const params = useSearchParams();
  const urlSearch = params.get("search") ?? "";
  const list = useListParams({ search: urlSearch, filters: { stock: params.get("stock") ?? undefined } });
  const { setSearch } = list;
  // The topbar search navigates here with ?search=…; keep the table in sync when already mounted.
  useEffect(() => {
    if (urlSearch) setSearch(urlSearch);
  }, [urlSearch, setSearch]);
  const query = useQuery({ queryKey: ["products", list.query], queryFn: () => productsService.list(list.query), placeholderData: keepPreviousData });
  const categories = useQuery({ queryKey: ["categories", "tree"], queryFn: () => categoriesService.tree() });
  const brands = useQuery({ queryKey: ["brands", "all"], queryFn: () => brandsService.list({ limit: 100 }) });
  const [importOpen, setImportOpen] = useState(false);
  const confirm = useConfirm();

  const bulk = useApiMutation((v: { ids: string[]; action: BulkAction }) => productsService.bulk(v.ids, v.action), {
    success: (r) => `${r.affected} ✓`,
    invalidate: [["products"]],
  });
  const remove = useApiMutation((id: string) => productsService.remove(id), { success: t("common.deleted"), invalidate: [["products"]] });

  const columns = useMemo<ColumnDef<Product, unknown>[]>(
    () => [
      {
        accessorKey: "nameEn",
        header: t("common.product"),
        cell: ({ row }) => {
          const p = row.original;
          return (
            <Link href={`/products/${p.id}`} className="flex min-w-[220px] items-center gap-3" onClick={(e) => e.stopPropagation()}>
              <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-btn border border-border bg-muted">
                <MediaImage
                  src={p.image}
                  alt=""
                  className="h-full w-full object-cover"
                  fallback={<Package className="h-5 w-5 text-muted-foreground" />}
                />
              </div>
              <div className="min-w-0">
                <p className="line-clamp-1 font-medium hover:text-primary">{pick(p, "name")}</p>
                <p className="font-mono text-xs text-muted-foreground" dir="ltr">
                  {p.sku}
                </p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {p.isFeatured && <Badge className="px-1.5 py-0 text-[10px]">{t("products.featured")}</Badge>}
                  {p.isBestSeller && (
                    <Badge variant="violet" className="px-1.5 py-0 text-[10px]">
                      {t("products.bestSeller")}
                    </Badge>
                  )}
                  {p.isNewArrival && (
                    <Badge variant="info" className="px-1.5 py-0 text-[10px]">
                      {t("products.newArrival")}
                    </Badge>
                  )}
                </div>
              </div>
            </Link>
          );
        },
      },
      {
        id: "category",
        header: t("products.category"),
        enableSorting: false,
        cell: ({ row }) => (
          <div className="text-sm">
            <p>{pick(row.original.category, "name") || "—"}</p>
            {row.original.subcategory && <p className="text-xs text-muted-foreground">{pick(row.original.subcategory, "name")}</p>}
          </div>
        ),
      },
      { id: "brand", header: t("products.brand"), enableSorting: false, cell: ({ row }) => row.original.brand?.name ?? "—" },
      {
        // Sorted by the YER price so products entered in YER and SAR compare correctly.
        accessorKey: "sellingPriceYER",
        header: t("products.sellingPrice"),
        cell: ({ row }) => <ProductPriceCell product={row.original} />,
      },
      {
        id: "margin",
        header: t("products.profitMargin"),
        enableSorting: false,
        cell: ({ row }) => {
          const m = Number(row.original.profitMargin ?? 0);
          return <span className={m < 20 ? "text-destructive tabular" : "tabular"}>{m.toFixed(1)}%</span>;
        },
      },
      {
        accessorKey: "stockQuantity",
        header: t("products.stockQuantity"),
        cell: ({ row }) => {
          const p = row.original;
          return (
            <div className="space-y-1">
              <p className="text-sm tabular">
                <span className="font-medium">{p.availableQuantity ?? p.stockQuantity - p.reservedQuantity}</span>
                <span className="text-muted-foreground"> / {p.stockQuantity}</span>
                {!!p.variantCount && <span className="ms-1 text-xs text-muted-foreground">({p.variantCount} var.)</span>}
              </p>
              {p.stockStatus && p.stockStatus !== "IN_STOCK" && <StatusBadge status={p.stockStatus} className="text-[10px]" />}
            </div>
          );
        },
      },
      { accessorKey: "soldCount", header: t("products.sold"), cell: ({ row }) => <span className="tabular">{row.original.soldCount}</span> },
      { accessorKey: "status", header: t("common.status"), enableSorting: false, cell: ({ row }) => <StatusBadge status={row.original.status} /> },
      {
        id: "actions",
        header: "",
        enableHiding: false,
        cell: ({ row }) => (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={t("common.actions")} onClick={(e) => e.stopPropagation()}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
              <DropdownMenuItem asChild>
                <Link href={`/products/${row.original.id}`}>
                  <Eye /> {t("common.view")}
                </Link>
              </DropdownMenuItem>
              {can("products:update") && (
                <DropdownMenuItem asChild>
                  <Link href={`/products/${row.original.id}/edit`}>
                    <Pencil /> {t("common.edit")}
                  </Link>
                </DropdownMenuItem>
              )}
              {can("products:delete") && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    destructive
                    onSelect={() =>
                      confirm.ask({ description: t("products.deleteConfirm"), confirmLabel: t("common.delete"), action: () => remove.mutateAsync(row.original.id) })
                    }
                  >
                    <Trash2 /> {t("common.delete")}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      },
    ],
    [t, pick, can, confirm, remove],
  );

  const categoryOptions = useMemo(() => flattenCategories(categories.data ?? [], (c) => pick(c, "name")), [categories.data, pick]);

  const doBulk = (ids: string[], action: BulkAction, clear: () => void) => {
    const run = () => bulk.mutateAsync({ ids, action }).then(clear);
    if (action === "delete" || action === "archive") confirm.ask({ confirmLabel: t(`products.bulk${action === "delete" ? "Delete" : "Archive"}`), action: run });
    else void run();
  };

  return (
    <>
      <PageHeader
        title={t("products.title")}
        description={t("products.subtitle")}
        actions={
          <>
            {can("products:create") && (
              <Button variant="outline" onClick={() => setImportOpen(true)}>
                <Upload /> {t("common.import")}
              </Button>
            )}
            {can("products:export") && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline">
                    <Download /> {t("common.export")}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => productsService.export("xlsx", list.query).catch((e) => toast.error(errorMessage(e)))}>
                    <FileSpreadsheet /> {t("common.exportXlsx")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => productsService.export("csv", list.query).catch((e) => toast.error(errorMessage(e)))}>
                    <Download /> {t("common.exportCsv")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {can("products:create") && (
              <Button asChild>
                <Link href="/products/new">
                  <Plus /> {t("products.new")}
                </Link>
              </Button>
            )}
          </>
        }
      />
      <CategoryCards
        categories={categories.data}
        isLoading={categories.isLoading}
        isError={categories.isError}
        onRetry={() => categories.refetch()}
        selectedId={list.filters.categoryId}
        onSelect={(id) => list.setFilter("categoryId", id)}
      />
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
        onRowClick={(p) => router.push(`/products/${p.id}`)}
        enableSelection={can("products:update")}
        getRowId={(p) => p.id}
        bulkActions={(ids, clear) => (
          <>
            <Button size="sm" variant="outline" onClick={() => doBulk(ids, "activate", clear)}>
              <CheckCircle2 /> {t("products.bulkActivate")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => doBulk(ids, "draft", clear)}>
              <FileEdit /> {t("products.bulkDraft")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => doBulk(ids, "feature", clear)}>
              <Star /> {t("products.bulkFeature")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => doBulk(ids, "unfeature", clear)}>
              <StarOff /> {t("products.bulkUnfeature")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => doBulk(ids, "archive", clear)}>
              <Archive /> {t("products.bulkArchive")}
            </Button>
            {can("products:delete") && (
              <Button size="sm" variant="destructive" onClick={() => doBulk(ids, "delete", clear)}>
                <Trash2 /> {t("products.bulkDelete")}
              </Button>
            )}
          </>
        )}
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
              label={t("common.status")}
              value={list.filters.status}
              onChange={(v) => list.setFilter("status", v)}
              options={["ACTIVE", "DRAFT", "ARCHIVED"].map((s) => ({ value: s, label: t(`status.${s}`) }))}
            />
            <FilterSelect
              label={t("products.stockFilter")}
              value={list.filters.stock}
              onChange={(v) => list.setFilter("stock", v)}
              options={[
                { value: "in", label: t("products.inStock") },
                { value: "low", label: t("products.lowStock") },
                { value: "out", label: t("products.outOfStock") },
              ]}
            />
            <FilterSelect
              label={t("products.visibility")}
              value={list.filters._flag}
              onChange={(v) => {
                list.setFilter("isFeatured", v === "isFeatured" ? "true" : undefined);
                list.setFilter("isBestSeller", v === "isBestSeller" ? "true" : undefined);
                list.setFilter("isNewArrival", v === "isNewArrival" ? "true" : undefined);
                list.setFilter("_flag", v);
              }}
              options={[
                { value: "isFeatured", label: t("products.featured") },
                { value: "isBestSeller", label: t("products.bestSeller") },
                { value: "isNewArrival", label: t("products.newArrival") },
              ]}
            />
          </>
        }
      />
      <ImportDialog open={importOpen} onOpenChange={setImportOpen} />
      {confirm.dialog}
    </>
  );
}
