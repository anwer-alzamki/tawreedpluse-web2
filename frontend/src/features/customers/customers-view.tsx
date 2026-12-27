"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { CheckCircle2, Eye, MoreHorizontal, Pencil, Trash2, UserX } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { useListParams } from "@/hooks/use-list-params";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { customersService } from "@/services/sales.service";
import type { Customer, CustomerStatus } from "@/types/models";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menus";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, FilterSelect } from "@/components/shared/data-table";
import { StatusBadge } from "@/components/shared/status-badge";
import { MoneyText } from "@/components/shared/money";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { ExportMenu } from "@/features/orders/orders-view";
import { CustomerAvatar, CustomerDialog, SegmentBadge } from "./customer-shared";

export function CustomersView() {
  const { t } = useT();
  const f = useFormat();
  const can = usePermission();
  const router = useRouter();
  const params = useSearchParams();
  const urlSearch = params.get("search") ?? "";
  const list = useListParams({ search: urlSearch, sorting: [{ id: "createdAt", desc: true }] });
  const { setSearch } = list;
  useEffect(() => {
    if (urlSearch) setSearch(urlSearch);
  }, [urlSearch, setSearch]);

  const query = useQuery({ queryKey: ["customers", list.query], queryFn: () => customersService.list(list.query), placeholderData: keepPreviousData });
  const [editing, setEditing] = useState<Customer | null>(null);
  const confirm = useConfirm();
  const exportMut = useApiMutation((format: "csv" | "xlsx") => customersService.export(list.query, format));
  const setStatus = useApiMutation(({ id, status }: { id: string; status: CustomerStatus }) => customersService.setStatus(id, status), {
    success: t("customers.statusUpdated"),
    invalidate: [["customers"]],
  });
  const remove = useApiMutation((id: string) => customersService.remove(id), { success: t("common.deleted"), invalidate: [["customers"]] });

  const columns = useMemo<ColumnDef<Customer, unknown>[]>(
    () => [
      {
        id: "fullName",
        accessorKey: "fullName",
        header: t("common.name"),
        cell: ({ row }) => (
          <div className="flex min-w-0 items-center gap-3">
            <CustomerAvatar customer={row.original} />
            <div className="min-w-0">
              <p className="truncate font-medium">{row.original.fullName}</p>
              <p className="truncate text-xs text-muted-foreground" dir="ltr" style={{ textAlign: "start" }}>
                {row.original.email}
              </p>
            </div>
          </div>
        ),
      },
      {
        id: "phone",
        header: t("common.phone"),
        enableSorting: false,
        cell: ({ row }) => (
          <span dir="ltr" className="whitespace-nowrap">
            {row.original.phone}
          </span>
        ),
      },
      { id: "city", header: t("common.city"), enableSorting: false, cell: ({ row }) => row.original.city || "—" },
      { id: "orderCount", accessorKey: "orderCount", header: t("customers.orderCount"), cell: ({ row }) => <span className="tabular">{f.number(row.original.orderCount)}</span> },
      { id: "totalSpend", accessorKey: "totalSpend", header: t("customers.totalSpend"), cell: ({ row }) => <MoneyText value={row.original.totalSpend} className="font-medium" /> },
      { id: "segment", header: t("customers.segment"), enableSorting: false, cell: ({ row }) => <SegmentBadge segment={row.original.segment} /> },
      { id: "lastOrderAt", accessorKey: "lastOrderAt", header: t("customers.lastOrder"), cell: ({ row }) => f.date(row.original.lastOrderAt) },
      { id: "status", header: t("common.status"), enableSorting: false, cell: ({ row }) => <StatusBadge status={row.original.status} /> },
      { id: "createdAt", accessorKey: "createdAt", header: t("customers.registered"), cell: ({ row }) => f.date(row.original.createdAt) },
      {
        id: "actions",
        header: "",
        enableHiding: false,
        cell: ({ row }) => {
          const c = row.original;
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={t("common.actions")} onClick={(e) => e.stopPropagation()}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                <DropdownMenuItem onSelect={() => router.push(`/customers/${c.id}`)}>
                  <Eye /> {t("common.view")}
                </DropdownMenuItem>
                {can("customers:update") && (
                  <>
                    <DropdownMenuItem onSelect={() => setEditing(c)}>
                      <Pencil /> {t("common.edit")}
                    </DropdownMenuItem>
                    {c.status === "ACTIVE" ? (
                      <DropdownMenuItem
                        onSelect={() =>
                          confirm.ask({
                            description: t("customers.suspendConfirm"),
                            confirmLabel: t("customers.suspend"),
                            action: () => setStatus.mutateAsync({ id: c.id, status: "SUSPENDED" }),
                          })
                        }
                      >
                        <UserX /> {t("customers.suspend")}
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem onSelect={() => setStatus.mutate({ id: c.id, status: "ACTIVE" })}>
                        <CheckCircle2 /> {t("customers.activate")}
                      </DropdownMenuItem>
                    )}
                  </>
                )}
                {can("customers:delete") && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      destructive
                      onSelect={() =>
                        confirm.ask({ description: t("customers.deleteConfirm"), confirmLabel: t("common.delete"), action: () => remove.mutateAsync(c.id) })
                      }
                    >
                      <Trash2 /> {t("common.delete")}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          );
        },
      },
    ],
    [t, f, can, router, confirm, setStatus, remove],
  );

  return (
    <>
      <PageHeader
        title={t("customers.title")}
        description={t("customers.subtitle")}
        actions={can("customers:export") && <ExportMenu loading={exportMut.isPending} onExport={(format) => exportMut.mutate(format)} />}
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
        onRowClick={(c) => router.push(`/customers/${c.id}`)}
        initialColumnVisibility={{ city: false, lastOrderAt: false }}
        filters={
          <FilterSelect
            label={t("common.status")}
            value={list.filters.status}
            onChange={(v) => list.setFilter("status", v)}
            options={[
              { value: "ACTIVE", label: t("status.ACTIVE") },
              { value: "SUSPENDED", label: t("status.SUSPENDED") },
            ]}
          />
        }
      />
      {editing && <CustomerDialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)} customer={editing} />}
      {confirm.dialog}
    </>
  );
}
