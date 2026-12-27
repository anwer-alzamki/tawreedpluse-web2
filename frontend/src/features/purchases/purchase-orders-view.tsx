"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Eye, MoreHorizontal, Pencil, Plus } from "lucide-react";
import { useT } from "@/lib/i18n";
import { toDateInput, useFormat } from "@/lib/format";
import { useListParams } from "@/hooks/use-list-params";
import { usePermission } from "@/hooks/use-permission";
import { purchaseOrdersService, suppliersService, type PurchaseOrderRow } from "@/services/purchasing.service";
import type { PurchaseOrderStatus } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/primitives";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/menus";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, FilterSelect } from "@/components/shared/data-table";
import { StatusBadge } from "@/components/shared/status-badge";
import { MoneyText } from "@/components/shared/money";
import { DateRangePicker, rangeToQuery } from "@/components/shared/date-range-picker";

export const PO_STATUSES: PurchaseOrderStatus[] = ["DRAFT", "ORDERED", "PARTIALLY_RECEIVED", "RECEIVED", "CANCELLED"];

export function PurchaseOrdersView() {
  const { t } = useT();
  const f = useFormat();
  const can = usePermission();
  const router = useRouter();
  const list = useListParams();
  const query = useQuery({
    queryKey: ["purchase-orders", list.query],
    queryFn: () => purchaseOrdersService.list(list.query),
    placeholderData: keepPreviousData,
  });
  const suppliers = useQuery({ queryKey: ["suppliers", "options"], queryFn: () => suppliersService.list({ limit: 100, sortBy: "name", sortOrder: "asc" }) });

  const columns = useMemo<ColumnDef<PurchaseOrderRow, unknown>[]>(
    () => [
      {
        accessorKey: "poNumber",
        header: t("purchases.poNumber"),
        cell: ({ row }) => (
          <Link href={`/purchase-orders/${row.original.id}`} className="font-medium text-primary hover:underline" dir="ltr" onClick={(e) => e.stopPropagation()}>
            {row.original.poNumber}
          </Link>
        ),
      },
      { id: "supplier", header: t("purchases.supplier"), enableSorting: false, cell: ({ row }) => row.original.supplier?.name ?? "—" },
      { accessorKey: "status", header: t("common.status"), enableSorting: false, cell: ({ row }) => <StatusBadge status={row.original.status} /> },
      {
        id: "items",
        header: t("purchases.items"),
        enableSorting: false,
        cell: ({ row }) => <Badge variant="muted">{row.original._count?.items ?? row.original.items?.length ?? 0}</Badge>,
      },
      { accessorKey: "totalAmount", header: t("purchases.total"), cell: ({ row }) => <MoneyText value={row.original.totalAmount} className="font-medium" /> },
      { id: "receivedAmount", header: t("purchases.receivedAmount"), enableSorting: false, cell: ({ row }) => <MoneyText value={row.original.receivedAmount} /> },
      {
        id: "outstanding",
        header: t("purchases.outstanding"),
        enableSorting: false,
        cell: ({ row }) => {
          const v = Number(row.original.outstandingAmount ?? 0);
          return <MoneyText value={v} className={v > 0 ? "text-[rgb(var(--warning))]" : "text-muted-foreground"} />;
        },
      },
      { accessorKey: "expectedDelivery", header: t("purchases.expectedDelivery"), cell: ({ row }) => f.date(row.original.expectedDelivery) },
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
                <DropdownMenuItem onSelect={() => router.push(`/purchase-orders/${row.original.id}`)}>
                  <Eye /> {t("common.view")}
                </DropdownMenuItem>
                {row.original.status === "DRAFT" && can("purchases:update") && (
                  <DropdownMenuItem onSelect={() => router.push(`/purchase-orders/${row.original.id}/edit`)}>
                    <Pencil /> {t("common.edit")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ),
      },
    ],
    [t, f, can, router],
  );

  const range = {
    from: list.filters.from ? toDateInput(list.filters.from) : undefined,
    to: list.filters.to ? toDateInput(list.filters.to) : undefined,
  };

  return (
    <>
      <PageHeader
        title={t("purchases.title")}
        description={t("purchases.subtitle")}
        actions={
          can("purchases:create") && (
            <Button asChild>
              <Link href="/purchase-orders/new">
                <Plus /> {t("purchases.new")}
              </Link>
            </Button>
          )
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
        onRowClick={(row) => router.push(`/purchase-orders/${row.id}`)}
        emptyAction={
          can("purchases:create") ? (
            <Button size="sm" asChild>
              <Link href="/purchase-orders/new">
                <Plus /> {t("purchases.new")}
              </Link>
            </Button>
          ) : undefined
        }
        filters={
          <>
            <FilterSelect
              label={t("common.status")}
              value={list.filters.status}
              onChange={(v) => list.setFilter("status", v)}
              options={PO_STATUSES.map((s) => ({ value: s, label: t(`status.${s}`) }))}
            />
            <FilterSelect
              label={t("purchases.supplier")}
              value={list.filters.supplierId}
              onChange={(v) => list.setFilter("supplierId", v)}
              options={(suppliers.data?.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
            />
            <DateRangePicker
              value={range}
              onChange={(r) => {
                const q = rangeToQuery(r);
                list.setFilter("from", q.from);
                list.setFilter("to", q.to);
              }}
            />
          </>
        }
      />
    </>
  );
}
