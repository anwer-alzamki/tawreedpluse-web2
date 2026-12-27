"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Download, Eye, MoreHorizontal, Pencil, Plus, Trash2, Truck } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { useListParams } from "@/hooks/use-list-params";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { suppliersService, type SupplierRow } from "@/services/purchasing.service";
import type { Supplier } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/primitives";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menus";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, FilterSelect } from "@/components/shared/data-table";
import { ActiveBadge } from "@/components/shared/status-badge";
import { MoneyText } from "@/components/shared/money";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { SupplierDialog } from "./supplier-dialog";

export function SuppliersView() {
  const { t } = useT();
  const f = useFormat();
  const can = usePermission();
  const router = useRouter();
  const list = useListParams();
  const query = useQuery({ queryKey: ["suppliers", list.query], queryFn: () => suppliersService.list(list.query), placeholderData: keepPreviousData });
  const [dialog, setDialog] = useState<{ open: boolean; supplier?: Supplier | null }>({ open: false });
  const confirm = useConfirm();
  const remove = useApiMutation((id: string) => suppliersService.remove(id), { success: t("common.deleted"), invalidate: [["suppliers"]] });
  const [exporting, setExporting] = useState(false);

  const columns = useMemo<ColumnDef<SupplierRow, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: t("common.name"),
        cell: ({ row }) => (
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-btn bg-accent">
              <Truck className="h-4 w-4 text-primary" aria-hidden />
            </div>
            <div className="min-w-0">
              <p className="truncate font-medium">{row.original.name}</p>
              {row.original.companyName && <p className="truncate text-xs text-muted-foreground">{row.original.companyName}</p>}
            </div>
          </div>
        ),
      },
      {
        id: "contact",
        header: t("suppliers.contact"),
        enableSorting: false,
        cell: ({ row }) => (
          <div className="text-sm">
            <p>{row.original.contactPerson || "—"}</p>
            {row.original.phone && (
              <p className="text-xs text-muted-foreground" dir="ltr">
                {row.original.phone}
              </p>
            )}
          </div>
        ),
      },
      {
        id: "purchaseOrderCount",
        header: t("suppliers.purchaseOrders"),
        enableSorting: false,
        cell: ({ row }) => <Badge variant="muted">{row.original.purchaseOrderCount ?? 0}</Badge>,
      },
      { id: "totalPurchased", header: t("suppliers.totalReceived"), enableSorting: false, cell: ({ row }) => <MoneyText value={row.original.totalPurchased} /> },
      { id: "totalPaid", header: t("suppliers.totalPaid"), enableSorting: false, cell: ({ row }) => <MoneyText value={row.original.totalPaid} /> },
      {
        id: "outstandingBalance",
        header: t("suppliers.outstanding"),
        enableSorting: false,
        cell: ({ row }) => {
          const v = Number(row.original.outstandingBalance ?? 0);
          return <MoneyText value={v} className={v > 0 ? "font-semibold text-[rgb(var(--warning))]" : "text-muted-foreground"} />;
        },
      },
      { accessorKey: "isActive", header: t("common.status"), enableSorting: false, cell: ({ row }) => <ActiveBadge active={row.original.isActive} /> },
      { accessorKey: "createdAt", header: t("common.createdAt"), cell: ({ row }) => f.date(row.original.createdAt) },
      {
        id: "actions",
        header: "",
        enableHiding: false,
        cell: ({ row }) => (
          <div onClick={(e) => e.stopPropagation()}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={t("common.actions")}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => router.push(`/suppliers/${row.original.id}`)}>
                  <Eye /> {t("common.view")}
                </DropdownMenuItem>
                {can("suppliers:update") && (
                  <DropdownMenuItem onSelect={() => setDialog({ open: true, supplier: row.original })}>
                    <Pencil /> {t("common.edit")}
                  </DropdownMenuItem>
                )}
                {can("suppliers:delete") && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      destructive
                      onSelect={() =>
                        confirm.ask({
                          description: t("suppliers.deleteConfirm"),
                          confirmLabel: t("common.delete"),
                          action: () => remove.mutateAsync(row.original.id),
                        })
                      }
                    >
                      <Trash2 /> {t("common.delete")}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ),
      },
    ],
    [t, f, can, confirm, remove, router],
  );

  async function doExport(format: "csv" | "xlsx") {
    setExporting(true);
    try {
      await suppliersService.export(list.query, format);
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <PageHeader
        title={t("suppliers.title")}
        description={t("suppliers.subtitle")}
        actions={
          <>
            {can("suppliers:export") && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" loading={exporting}>
                    <Download /> {t("common.export")}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => void doExport("csv")}>{t("common.exportCsv")}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void doExport("xlsx")}>{t("common.exportXlsx")}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {can("suppliers:create") && (
              <Button onClick={() => setDialog({ open: true, supplier: null })}>
                <Plus /> {t("suppliers.new")}
              </Button>
            )}
          </>
        }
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
        activeFilterCount={list.activeFilterCount}
        onResetFilters={list.resetFilters}
        onRowClick={(row) => router.push(`/suppliers/${row.id}`)}
        emptyAction={
          can("suppliers:create") ? (
            <Button size="sm" onClick={() => setDialog({ open: true, supplier: null })}>
              <Plus /> {t("suppliers.new")}
            </Button>
          ) : undefined
        }
        filters={
          <>
            <FilterSelect
              label={t("common.status")}
              value={list.filters.isActive}
              onChange={(v) => list.setFilter("isActive", v)}
              options={[
                { value: "true", label: t("common.active") },
                { value: "false", label: t("common.inactive") },
              ]}
            />
            <FilterSelect
              label={t("suppliers.balanceFilter")}
              value={list.filters.hasBalance}
              onChange={(v) => list.setFilter("hasBalance", v)}
              options={[{ value: "true", label: t("suppliers.hasBalance") }]}
            />
          </>
        }
      />
      <SupplierDialog open={dialog.open} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} supplier={dialog.supplier} />
      {confirm.dialog}
    </>
  );
}
