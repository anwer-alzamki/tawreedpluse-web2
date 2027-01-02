"use client";

import { useEffect, useMemo } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Download, Eye, FileSpreadsheet, MoreHorizontal, Printer } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { useListParams } from "@/hooks/use-list-params";
import { usePermission } from "@/hooks/use-permission";
import { ordersService } from "@/services/sales.service";
import { paymentMethodsService } from "@/services/payment-methods.service";
import { resolveOrderPaymentLabel } from "@/features/payment-methods/payment-methods-helpers";
import type { Order } from "@/types/models";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/menus";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, FilterSelect } from "@/components/shared/data-table";
import { DateRangePicker } from "@/components/shared/date-range-picker";
import { StatusBadge } from "@/components/shared/status-badge";
import { MoneyText } from "@/components/shared/money";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { ORDER_STATUSES, PAYMENT_METHODS, PAYMENT_STATUSES } from "./order-helpers";

export function ExportMenu({ onExport, loading }: { onExport: (format: "csv" | "xlsx") => void; loading?: boolean }) {
  const { t } = useT();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" loading={loading}>
          <Download /> {t("common.export")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onExport("csv")}>
          <FileSpreadsheet /> {t("common.exportCsv")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onExport("xlsx")}>
          <FileSpreadsheet /> {t("common.exportXlsx")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function OrdersView() {
  const { t, locale, pick } = useT();
  const f = useFormat();
  const can = usePermission();
  const router = useRouter();
  const params = useSearchParams();
  const urlSearch = params.get("search") ?? "";
  const list = useListParams({
    search: urlSearch,
    sorting: [{ id: "placedAt", desc: true }],
    filters: { status: params.get("status") ?? undefined, paymentStatus: params.get("paymentStatus") ?? undefined },
  });
  const { setSearch } = list;

  // The global topbar search navigates here with ?search=…; keep the table in sync when already on the page.
  useEffect(() => {
    if (urlSearch) setSearch(urlSearch);
  }, [urlSearch, setSearch]);

  const query = useQuery({
    queryKey: ["orders", list.query],
    queryFn: () => ordersService.list(list.query),
    placeholderData: keepPreviousData,
    refetchInterval: 10_000,
    refetchOnWindowFocus: true,
  });
  const paymentMethodsQuery = useQuery({
    queryKey: ["payment-methods", "order-filter"],
    queryFn: () => paymentMethodsService.list({ page: 1, limit: 100, status: "ALL" }),
    enabled: can("payment_methods:view"),
  });
  const dynamicMethods = paymentMethodsQuery.data?.data ?? [];
  const exportMut = useApiMutation((format: "csv" | "xlsx") => ordersService.export(list.query, format));

  const columns = useMemo<ColumnDef<Order, unknown>[]>(
    () => [
      {
        id: "orderNumber",
        accessorKey: "orderNumber",
        header: t("orders.orderNumber"),
        cell: ({ row }) => (
          <Link
            href={`/orders/${row.original.id}`}
            className="font-medium text-primary hover:underline"
            dir="ltr"
            onClick={(e) => e.stopPropagation()}
          >
            {row.original.orderNumber}
          </Link>
        ),
      },
      {
        id: "customer",
        header: t("orders.customer"),
        enableSorting: false,
        cell: ({ row }) =>
          row.original.customer ? (
            <div className="min-w-0">
              <p className="truncate font-medium">{row.original.customer.fullName}</p>
              <p className="truncate text-xs text-muted-foreground" dir="ltr">
                {row.original.customer.phone}
              </p>
            </div>
          ) : (
            "—"
          ),
      },
      { id: "placedAt", accessorKey: "placedAt", header: t("orders.placedAt"), cell: ({ row }) => f.dateTime(row.original.placedAt) },
      {
        id: "items",
        header: t("orders.items"),
        enableSorting: false,
        cell: ({ row }) => f.number(row.original.itemCount ?? row.original._count?.items ?? row.original.items?.length ?? 0),
      },
      {
        id: "totalAmount",
        accessorKey: "totalAmount",
        header: t("orders.total"),
        cell: ({ row }) => <MoneyText value={row.original.totalAmount} currency={row.original.currency} className="font-medium" />,
      },
      {
        id: "paymentMethod",
        header: t("orders.paymentMethod"),
        enableSorting: false,
        cell: ({ row }) => <span className="text-sm">{resolveOrderPaymentLabel(row.original, locale, t)}</span>,
      },
      {
        id: "paymentStatus",
        header: t("orders.paymentStatus"),
        enableSorting: false,
        cell: ({ row }) => <StatusBadge status={row.original.paymentStatus} />,
      },
      { id: "status", accessorKey: "status", header: t("common.status"), cell: ({ row }) => <StatusBadge status={row.original.status} /> },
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
              <DropdownMenuItem onSelect={() => router.push(`/orders/${row.original.id}`)}>
                <Eye /> {t("common.view")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => router.push(`/orders/${row.original.id}/invoice`)}>
                <Printer /> {t("orders.printInvoice")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      },
    ],
    [t, locale, f, router],
  );

  return (
    <>
      <PageHeader
        title={t("orders.title")}
        description={t("orders.subtitle")}
        actions={can("orders:export") && <ExportMenu loading={exportMut.isPending} onExport={(format) => exportMut.mutate(format)} />}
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
        searchPlaceholder={t("topbar.searchPlaceholder")}
        activeFilterCount={list.activeFilterCount}
        onResetFilters={list.resetFilters}
        onRowClick={(o) => router.push(`/orders/${o.id}`)}
        emptyTitle={t("common.noData")}
        initialColumnVisibility={{ paymentMethod: false }}
        filters={
          <>
            <FilterSelect
              label={t("common.status")}
              value={list.filters.status}
              onChange={(v) => list.setFilter("status", v)}
              options={ORDER_STATUSES.map((s) => ({ value: s, label: t(`status.${s}`) }))}
            />
            <FilterSelect
              label={t("orders.paymentStatus")}
              value={list.filters.paymentStatus}
              onChange={(v) => list.setFilter("paymentStatus", v)}
              options={PAYMENT_STATUSES.map((s) => ({ value: s, label: t(`status.${s}`) }))}
            />
            {dynamicMethods.length > 0 ? (
              <FilterSelect
                label={t("orders.paymentMethod")}
                value={list.filters.paymentMethodId}
                onChange={(v) => list.setFilter("paymentMethodId", v)}
                options={dynamicMethods.map((m) => ({ value: m.id, label: pick(m, "name") || m.nameEn }))}
              />
            ) : (
              <FilterSelect
                label={t("orders.paymentMethod")}
                value={list.filters.paymentMethod}
                onChange={(v) => list.setFilter("paymentMethod", v)}
                options={PAYMENT_METHODS.map((m) => ({ value: m, label: t(`paymentMethod.${m}`) }))}
              />
            )}
            <DateRangePicker
              value={{ from: list.filters.from, to: list.filters.to }}
              onChange={(r) => {
                list.setFilter("from", r.from);
                list.setFilter("to", r.to);
              }}
            />
          </>
        }
      />
    </>
  );
}
