"use client";

import { useMemo, useState } from "react";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type RowSelectionState,
  type SortingState,
  type VisibilityState,
  type OnChangeFn,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Columns3, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import type { PageMeta } from "@/types/api";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { Card, Checkbox, Skeleton } from "@/components/ui/primitives";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/menus";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, ErrorState } from "./states";

export interface DataTableProps<T> {
  columns: ColumnDef<T, unknown>[];
  data: T[] | undefined;
  meta?: PageMeta;
  isLoading?: boolean;
  isError?: boolean;
  error?: unknown;
  onRetry?: () => void;
  // server-side state
  page?: number;
  onPageChange?: (page: number) => void;
  limit?: number;
  onLimitChange?: (limit: number) => void;
  sorting?: SortingState;
  onSortingChange?: OnChangeFn<SortingState>;
  search?: string;
  onSearchChange?: (v: string) => void;
  searchPlaceholder?: string;
  // toolbar
  filters?: React.ReactNode;
  toolbarActions?: React.ReactNode;
  activeFilterCount?: number;
  onResetFilters?: () => void;
  // selection
  enableSelection?: boolean;
  getRowId?: (row: T) => string;
  bulkActions?: (selectedIds: string[], clear: () => void) => React.ReactNode;
  onRowClick?: (row: T) => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  className?: string;
  /** Hide card chrome (when embedded inside another card) */
  bare?: boolean;
  initialColumnVisibility?: VisibilityState;
}

export function DataTable<T>({
  columns,
  data,
  meta,
  isLoading,
  isError,
  error,
  onRetry,
  page,
  onPageChange,
  limit,
  onLimitChange,
  sorting,
  onSortingChange,
  search,
  onSearchChange,
  searchPlaceholder,
  filters,
  toolbarActions,
  activeFilterCount,
  onResetFilters,
  enableSelection,
  getRowId,
  bulkActions,
  onRowClick,
  emptyTitle,
  emptyDescription,
  emptyAction,
  className,
  bare,
  initialColumnVisibility,
}: DataTableProps<T>) {
  const { t } = useT();
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>(initialColumnVisibility ?? {});

  const allColumns = useMemo<ColumnDef<T, unknown>[]>(() => {
    if (!enableSelection) return columns;
    const select: ColumnDef<T, unknown> = {
      id: "__select",
      enableSorting: false,
      enableHiding: false,
      size: 40,
      header: ({ table }) => (
        <Checkbox
          aria-label="Select all"
          checked={table.getIsAllPageRowsSelected() ? true : table.getIsSomePageRowsSelected() ? "indeterminate" : false}
          onCheckedChange={(v) => table.toggleAllPageRowsSelected(!!v)}
        />
      ),
      cell: ({ row }) => (
        <Checkbox
          aria-label="Select row"
          checked={row.getIsSelected()}
          onCheckedChange={(v) => row.toggleSelected(!!v)}
          onClick={(e) => e.stopPropagation()}
        />
      ),
    };
    return [select, ...columns];
  }, [columns, enableSelection]);

  const table = useReactTable({
    data: data ?? [],
    columns: allColumns,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    manualSorting: true,
    pageCount: meta?.totalPages ?? -1,
    state: { sorting: sorting ?? [], rowSelection, columnVisibility },
    onSortingChange,
    onRowSelectionChange: setRowSelection,
    onColumnVisibilityChange: setColumnVisibility,
    enableRowSelection: !!enableSelection,
    getRowId: getRowId ? (row) => getRowId(row) : undefined,
    enableSortingRemoval: true,
  });

  const selectedIds = Object.keys(rowSelection).filter((k) => rowSelection[k]);
  const clearSelection = () => setRowSelection({});
  const hideable = table.getAllLeafColumns().filter((c) => c.getCanHide() && c.id !== "__select" && c.id !== "actions");
  const colCount = table.getVisibleLeafColumns().length;
  const showToolbar = !!onSearchChange || !!filters || !!toolbarActions || hideable.length > 0;

  const content = (
    <>
      {showToolbar && (
        <div className="flex flex-col gap-3 border-b border-border p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 flex-wrap items-center gap-2">
            {onSearchChange && (
              <div className="relative w-full sm:w-72">
                <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  value={search ?? ""}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder={searchPlaceholder ?? t("common.searchPlaceholder")}
                  className="ps-9"
                  aria-label={t("common.search")}
                />
              </div>
            )}
            {filters}
            {!!activeFilterCount && onResetFilters && (
              <Button variant="ghost" size="sm" onClick={onResetFilters}>
                <X /> {t("common.clearFilters")}
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {toolbarActions}
            {hideable.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" aria-label={t("common.columns")}>
                    <Columns3 /> <span className="hidden sm:inline">{t("common.columns")}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>{t("common.columns")}</DropdownMenuLabel>
                  {hideable.map((col) => (
                    <DropdownMenuCheckboxItem
                      key={col.id}
                      checked={col.getIsVisible()}
                      onCheckedChange={(v) => col.toggleVisibility(!!v)}
                      onSelect={(e) => e.preventDefault()}
                    >
                      {typeof col.columnDef.header === "string" ? col.columnDef.header : (col.columnDef.meta as { label?: string } | undefined)?.label ?? col.id}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
      )}

      {enableSelection && selectedIds.length > 0 && bulkActions && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-accent/50 px-4 py-2.5">
          <span className="text-sm font-medium">{t("common.selected", { count: selectedIds.length })}</span>
          <div className="flex flex-wrap gap-2">{bulkActions(selectedIds, clearSelection)}</div>
          <Button variant="ghost" size="sm" className="ms-auto" onClick={clearSelection}>
            <X /> {t("common.clearFilters").split(" ")[0]}
          </Button>
        </div>
      )}

      <Table>
        <TableHeader>
          {table.getHeaderGroups().map((hg) => (
            <TableRow key={hg.id} className="hover:bg-transparent">
              {hg.headers.map((header) => {
                const canSort = header.column.getCanSort() && !!onSortingChange;
                const sorted = header.column.getIsSorted();
                return (
                  <TableHead
                    key={header.id}
                    style={header.column.columnDef.size && header.column.columnDef.size < 100 ? { width: header.column.columnDef.size } : undefined}
                    aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                  >
                    {header.isPlaceholder ? null : canSort ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={header.column.getToggleSortingHandler()}
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        {sorted === "asc" ? (
                          <ArrowUp className="h-3.5 w-3.5" />
                        ) : sorted === "desc" ? (
                          <ArrowDown className="h-3.5 w-3.5" />
                        ) : (
                          <ArrowUpDown className="h-3.5 w-3.5 opacity-40" />
                        )}
                      </button>
                    ) : (
                      flexRender(header.column.columnDef.header, header.getContext())
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {isLoading ? (
            Array.from({ length: Math.min(limit ?? 8, 8) }).map((_, i) => (
              <TableRow key={i} className="hover:bg-transparent">
                {Array.from({ length: colCount }).map((__, j) => (
                  <TableCell key={j}>
                    <Skeleton className="h-4 w-full max-w-[160px]" />
                  </TableCell>
                ))}
              </TableRow>
            ))
          ) : isError ? (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={colCount}>
                <ErrorState error={error} onRetry={onRetry} />
              </TableCell>
            </TableRow>
          ) : table.getRowModel().rows.length === 0 ? (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={colCount}>
                <EmptyState
                  title={activeFilterCount ? t("common.noResults") : emptyTitle}
                  description={activeFilterCount ? undefined : emptyDescription}
                  action={activeFilterCount ? undefined : emptyAction}
                />
              </TableCell>
            </TableRow>
          ) : (
            table.getRowModel().rows.map((row) => (
              <TableRow
                key={row.id}
                data-state={row.getIsSelected() ? "selected" : undefined}
                className={cn(onRowClick && "cursor-pointer")}
                onClick={onRowClick ? () => onRowClick(row.original) : undefined}
              >
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</TableCell>
                ))}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>

      {meta && onPageChange && (
        <div className="flex flex-col items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm sm:flex-row">
          <p className="text-muted-foreground">{t("common.results", { count: meta.total })}</p>
          <div className="flex items-center gap-3">
            {onLimitChange && (
              <label className="flex items-center gap-2 text-muted-foreground">
                <span className="hidden sm:inline">{t("common.rowsPerPage")}</span>
                <NativeSelect className="h-8 w-[76px] py-0 text-xs" value={limit} onChange={(e) => onLimitChange(Number(e.target.value))}>
                  {[10, 20, 50, 100].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </NativeSelect>
              </label>
            )}
            <span className="tabular text-muted-foreground">{t("common.pageOf", { page: meta.page, total: meta.totalPages })}</span>
            <div className="flex gap-1">
              <Button
                variant="outline"
                size="icon-sm"
                disabled={(page ?? 1) <= 1}
                onClick={() => onPageChange((page ?? 1) - 1)}
                aria-label={t("common.previous")}
              >
                <ChevronLeft className="rtl-flip" />
              </Button>
              <Button
                variant="outline"
                size="icon-sm"
                disabled={(page ?? 1) >= meta.totalPages}
                onClick={() => onPageChange((page ?? 1) + 1)}
                aria-label={t("common.next")}
              >
                <ChevronRight className="rtl-flip" />
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  if (bare) return <div className={className}>{content}</div>;
  return <Card className={cn("overflow-hidden", className)}>{content}</Card>;
}

/** Compact native-select filter for the table toolbar. */
export function FilterSelect({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string;
  value: string | undefined;
  onChange: (v: string | undefined) => void;
  options: Array<{ value: string; label: string }>;
  className?: string;
}) {
  const { t } = useT();
  return (
    <NativeSelect
      aria-label={label}
      className={cn("h-10 w-auto min-w-[140px]", className)}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value || undefined)}
    >
      <option value="">
        {label}: {t("common.all")}
      </option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </NativeSelect>
  );
}
