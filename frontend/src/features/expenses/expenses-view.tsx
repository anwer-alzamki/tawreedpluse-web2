"use client";

import { useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Download, FileText, MoreHorizontal, Pencil, Plus, Tags, Trash2, Wallet } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { useListParams } from "@/hooks/use-list-params";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { expensesService } from "@/services/purchasing.service";
import type { Expense } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Badge, Card } from "@/components/ui/primitives";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/menus";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, FilterSelect } from "@/components/shared/data-table";
import { MoneyText } from "@/components/shared/money";
import { DateRangePicker } from "@/components/shared/date-range-picker";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { Skeleton } from "@/components/ui/primitives";
import { SETTLEMENT_METHODS } from "@/features/suppliers/supplier-payment-dialog";
import { ExpenseDialog } from "./expense-dialog";
import { ExpenseCategoriesDialog } from "./expense-categories-dialog";

export function ExpensesView() {
  const { t, pick } = useT();
  const f = useFormat();
  const can = usePermission();
  const list = useListParams({ sorting: [{ id: "expenseDate", desc: true }] });
  const query = useQuery({ queryKey: ["expenses", list.query], queryFn: () => expensesService.list(list.query), placeholderData: keepPreviousData });
  const categories = useQuery({ queryKey: ["expense-categories"], queryFn: () => expensesService.categories() });
  const [dialog, setDialog] = useState<{ open: boolean; expense?: Expense | null }>({ open: false });
  const [catsOpen, setCatsOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const confirm = useConfirm();
  const remove = useApiMutation((id: string) => expensesService.remove(id), { success: t("common.deleted"), invalidate: [["expenses"], ["reports"]] });

  const columns = useMemo<ColumnDef<Expense, unknown>[]>(
    () => [
      { accessorKey: "expenseDate", header: t("expenses.expenseDate"), cell: ({ row }) => <span className="whitespace-nowrap">{f.date(row.original.expenseDate)}</span> },
      {
        accessorKey: "title",
        header: t("expenses.titleField"),
        enableSorting: false,
        cell: ({ row }) => (
          <div className="min-w-0 max-w-[260px]">
            <p className="truncate font-medium">{row.original.title}</p>
            {(row.original.vendor || row.original.reference) && (
              <p className="truncate text-xs text-muted-foreground">{[row.original.vendor, row.original.reference].filter(Boolean).join(" · ")}</p>
            )}
          </div>
        ),
      },
      {
        id: "category",
        header: t("expenses.category"),
        enableSorting: false,
        cell: ({ row }) =>
          row.original.category ? (
            <div className="flex flex-wrap items-center gap-1">
              <Badge variant="default">{pick(row.original.category, "name")}</Badge>
              {row.original.category.excludeFromPnl && (
                <Badge variant="violet" title={t("expenses.excludeHint")}>
                  {t("expenses.excluded")}
                </Badge>
              )}
            </div>
          ) : (
            "—"
          ),
      },
      { id: "paymentMethod", header: t("expenses.paymentMethod"), enableSorting: false, cell: ({ row }) => t(`settlementMethod.${row.original.paymentMethod}`) },
      { accessorKey: "amount", header: t("common.amount"), cell: ({ row }) => <MoneyText value={row.original.amount} className="font-semibold" /> },
      {
        id: "receipt",
        header: t("expenses.receipt"),
        enableSorting: false,
        cell: ({ row }) =>
          row.original.receiptUrl ? (
            <a
              href={row.original.receiptUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              onClick={(e) => e.stopPropagation()}
            >
              <FileText className="h-3.5 w-3.5" /> {t("expenses.viewReceipt")}
            </a>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      { id: "recordedBy", header: t("expenses.recordedBy"), enableSorting: false, cell: ({ row }) => row.original.recordedBy?.fullName ?? "—" },
      {
        id: "actions",
        header: "",
        enableHiding: false,
        cell: ({ row }) =>
          (can("expenses:update") || can("expenses:delete")) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={t("common.actions")}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {can("expenses:update") && (
                  <DropdownMenuItem onSelect={() => setDialog({ open: true, expense: row.original })}>
                    <Pencil /> {t("common.edit")}
                  </DropdownMenuItem>
                )}
                {can("expenses:delete") && (
                  <DropdownMenuItem
                    destructive
                    onSelect={() =>
                      confirm.ask({ description: t("expenses.deleteConfirm"), confirmLabel: t("common.delete"), action: () => remove.mutateAsync(row.original.id) })
                    }
                  >
                    <Trash2 /> {t("common.delete")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          ),
      },
    ],
    [t, f, pick, can, confirm, remove],
  );

  async function doExport(format: "csv" | "xlsx") {
    setExporting(true);
    try {
      await expensesService.export(list.query, format);
    } finally {
      setExporting(false);
    }
  }

  const cats = categories.data ?? [];
  const total = query.data?.meta?.totalAmount;

  return (
    <>
      <PageHeader
        title={t("expenses.title")}
        description={t("expenses.subtitle")}
        actions={
          <>
            <Button variant="outline" onClick={() => setCatsOpen(true)}>
              <Tags /> {t("expenses.manageCategories")}
            </Button>
            {can("expenses:export") && (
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
            {can("expenses:create") && (
              <Button onClick={() => setDialog({ open: true, expense: null })}>
                <Plus /> {t("expenses.new")}
              </Button>
            )}
          </>
        }
      />

      <Card className="mb-4 flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary-soft text-primary">
            <Wallet className="h-5 w-5" aria-hidden />
          </div>
          <div>
            <p className="text-sm text-muted-foreground">{t("expenses.totalInPeriod")}</p>
            {query.isLoading ? <Skeleton className="mt-1 h-7 w-32" /> : <MoneyText value={total ?? 0} className="text-2xl font-semibold" />}
          </div>
        </div>
        <p className="text-sm text-muted-foreground">{t("common.results", { count: query.data?.meta.total ?? 0 })}</p>
      </Card>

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
        emptyAction={
          can("expenses:create") ? (
            <Button size="sm" onClick={() => setDialog({ open: true, expense: null })}>
              <Plus /> {t("expenses.new")}
            </Button>
          ) : undefined
        }
        filters={
          <>
            <FilterSelect
              label={t("expenses.category")}
              value={list.filters.categoryId}
              onChange={(v) => list.setFilter("categoryId", v)}
              options={cats.map((c) => ({ value: c.id, label: pick(c, "name") }))}
            />
            <FilterSelect
              label={t("expenses.paymentMethod")}
              value={list.filters.paymentMethod}
              onChange={(v) => list.setFilter("paymentMethod", v)}
              options={SETTLEMENT_METHODS.map((m) => ({ value: m, label: t(`settlementMethod.${m}`) }))}
            />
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
      <ExpenseDialog open={dialog.open} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} expense={dialog.expense} categories={cats} />
      <ExpenseCategoriesDialog
        open={catsOpen}
        onOpenChange={setCatsOpen}
        categories={cats}
        isLoading={categories.isLoading}
        isError={categories.isError}
        error={categories.error}
        onRetry={() => categories.refetch()}
      />
      {confirm.dialog}
    </>
  );
}
