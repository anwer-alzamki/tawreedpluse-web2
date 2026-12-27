"use client";

import { useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Eye } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { api } from "@/lib/api-client";
import { useListParams } from "@/hooks/use-list-params";
import { auditService } from "@/services/admin.service";
import type { AuditLog } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/primitives";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, FilterSelect } from "@/components/shared/data-table";
import { DateRangePicker, rangeToQuery, type DateRange } from "@/components/shared/date-range-picker";
import { JsonDiff } from "@/components/shared/json-diff";

const ACTIONS = ["CREATE", "UPDATE", "DELETE", "STATUS_CHANGE", "LOGIN", "LOGIN_FAILED", "PASSWORD_CHANGE", "EXPORT", "IMPORT"];

function actionVariant(a: string): "success" | "info" | "destructive" | "warning" | "muted" | "default" {
  if (a === "CREATE") return "success";
  if (a === "UPDATE" || a === "STATUS_CHANGE") return "info";
  if (a === "DELETE" || a === "LOGIN_FAILED") return "destructive";
  if (a === "LOGIN") return "muted";
  return "default";
}

export function AuditView() {
  const { t } = useT();
  const f = useFormat();
  const list = useListParams({ limit: 50 });
  const [range, setRange] = useState<DateRange>({});
  const [selected, setSelected] = useState<AuditLog | null>(null);
  const entityTypes = useQuery({ queryKey: ["audit", "entity-types"], queryFn: () => api.get<string[]>("/admin/audit-logs/entity-types") });
  const q = { ...list.query, ...rangeToQuery(range) };
  const query = useQuery({ queryKey: ["audit", q], queryFn: () => auditService.list(q), placeholderData: keepPreviousData });

  const columns = useMemo<ColumnDef<AuditLog, unknown>[]>(
    () => [
      { accessorKey: "createdAt", header: t("common.date"), enableSorting: false, cell: ({ row }) => <span className="whitespace-nowrap text-sm">{f.dateTime(row.original.createdAt)}</span> },
      {
        id: "user",
        header: t("common.user"),
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{row.original.user?.fullName ?? "—"}</p>
            <p className="truncate text-xs text-muted-foreground" dir="ltr">
              {row.original.userEmail ?? row.original.user?.email}
            </p>
          </div>
        ),
      },
      { accessorKey: "action", header: t("audit.action"), cell: ({ row }) => <Badge variant={actionVariant(row.original.action)}>{row.original.action}</Badge> },
      {
        accessorKey: "entityType",
        header: t("audit.entity"),
        cell: ({ row }) => (
          <div>
            <p className="text-sm font-medium">{row.original.entityType}</p>
            {row.original.entityId && (
              <p className="max-w-[180px] truncate font-mono text-[11px] text-muted-foreground" dir="ltr">
                {row.original.entityId}
              </p>
            )}
          </div>
        ),
      },
      {
        id: "path",
        header: "Endpoint",
        cell: ({ row }) =>
          row.original.path ? (
            <code className="text-xs text-muted-foreground" dir="ltr">
              {row.original.method} {row.original.path}
            </code>
          ) : (
            "—"
          ),
      },
      { accessorKey: "ipAddress", header: t("audit.ip"), cell: ({ row }) => <span dir="ltr" className="font-mono text-xs">{row.original.ipAddress ?? "—"}</span> },
      {
        id: "actions",
        header: "",
        enableHiding: false,
        cell: ({ row }) => (
          <Button variant="ghost" size="icon-sm" onClick={() => setSelected(row.original)} aria-label={t("audit.changes")}>
            <Eye />
          </Button>
        ),
      },
    ],
    [t, f],
  );

  return (
    <>
      <PageHeader title={t("audit.title")} description={t("audit.subtitle")} />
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
        searchPlaceholder={`${t("common.email")} / path`}
        activeFilterCount={list.activeFilterCount + (range.from || range.to ? 1 : 0)}
        onResetFilters={() => {
          list.resetFilters();
          setRange({});
        }}
        onRowClick={setSelected}
        filters={
          <>
            <FilterSelect
              label={t("audit.entity")}
              value={list.filters.entityType}
              onChange={(v) => list.setFilter("entityType", v)}
              options={(entityTypes.data ?? []).map((e) => ({ value: e, label: e }))}
            />
            <FilterSelect label={t("audit.action")} value={list.filters.action} onChange={(v) => list.setFilter("action", v)} options={ACTIONS.map((a) => ({ value: a, label: a }))} />
            <DateRangePicker value={range} onChange={(r) => { setRange(r); list.setPage(1); }} />
          </>
        }
      />
      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent size="xl">
          <DialogHeader>
            <DialogTitle>
              {selected?.action} · {selected?.entityType}
            </DialogTitle>
            <DialogDescription>
              {selected && f.dateTime(selected.createdAt)} · {selected?.userEmail ?? selected?.user?.email} · <span dir="ltr">{selected?.ipAddress}</span>
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4 pb-6">
            {selected?.path && (
              <code className="block rounded-btn bg-muted px-3 py-2 text-xs" dir="ltr">
                {selected.method} {selected.path}
              </code>
            )}
            {selected && (selected.oldValues != null || selected.newValues != null) ? (
              <JsonDiff before={selected.oldValues ?? undefined} after={selected.newValues ?? undefined} beforeLabel={t("audit.before")} afterLabel={t("audit.after")} />
            ) : (
              <p className="text-sm text-muted-foreground">{t("audit.noChanges")}</p>
            )}
            {selected?.userAgent && (
              <p className="break-all text-xs text-muted-foreground" dir="ltr">
                {selected.userAgent}
              </p>
            )}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}
