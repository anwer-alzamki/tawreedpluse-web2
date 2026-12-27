"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  CreditCard,
  Eye,
  Landmark,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { useDebounce } from "@/hooks/use-debounce";
import { useListParams } from "@/hooks/use-list-params";
import { usePermission } from "@/hooks/use-permission";
import type { DynamicPaymentMethod } from "@/types/models";
import { PAYMENT_METHOD_TYPES } from "@/schemas/payment-methods.schema";
import { Button } from "@/components/ui/button";
import { Badge, Switch } from "@/components/ui/primitives";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { DataTable, FilterSelect } from "@/components/shared/data-table";
import { MediaImage } from "@/components/shared/media-image";
import { StatusBadge } from "@/components/shared/status-badge";
import { Can } from "@/components/layout/require-permission";
import { useConfirm } from "@/components/shared/confirm-dialog";
import {
  extractDistinctMethodCities,
  formatFeeSummary,
  primaryMethodAccount,
} from "./payment-methods-helpers";
import {
  useDeletePaymentMethod,
  usePaymentMethodCities,
  usePaymentMethods,
  usePaymentMethodSummary,
  useReorderPaymentMethods,
  useRestorePaymentMethod,
  useTogglePaymentMethodStatus,
} from "./use-payment-methods";
import { PaymentMethodViewDialog } from "./payment-method-view-dialog";

export function PaymentMethodsView() {
  const { t, locale, pick } = useT();
  const f = useFormat();
  const router = useRouter();
  const can = usePermission();
  const canUpdate = can("payment_methods:update");
  const canDelete = can("payment_methods:delete");

  const list = useListParams({
    limit: 20,
    sorting: [{ id: "sortOrder", desc: false }],
    filters: { type: undefined, status: undefined, city: undefined },
  });
  const debouncedSearch = useDebounce(list.search, 300);

  const summary = usePaymentMethodSummary(true);
  const citiesQuery = usePaymentMethodCities(true);
  const methodsQuery = usePaymentMethods({
    ...list.query,
    status: list.filters.status ?? "ALL",
    search: debouncedSearch || undefined,
  });

  const toggleStatus = useTogglePaymentMethodStatus();
  const restoreMethod = useRestorePaymentMethod();
  const reorderMethods = useReorderPaymentMethods();
  const deleteMethod = useDeletePaymentMethod();
  const { ask, dialog } = useConfirm();

  const [viewingMethod, setViewingMethod] = useState<DynamicPaymentMethod | null>(null);
  const [reorderAnnouncement, setReorderAnnouncement] = useState("");
  const tableContainerRef = useRef<HTMLDivElement>(null);

  const currentRows = useMemo(() => methodsQuery.data?.data ?? [], [methodsQuery.data?.data]);
  const canInlineReorder =
    canUpdate &&
    !debouncedSearch &&
    !list.filters.type &&
    !list.filters.city &&
    (list.filters.status === undefined || list.filters.status === "ALL") &&
    (list.sorting[0]?.id === "sortOrder" && !list.sorting[0]?.desc);

  const typeOptions = useMemo(
    () => PAYMENT_METHOD_TYPES.map((mt) => ({ value: mt, label: t(`paymentMethods.types.${mt}`) })),
    [t],
  );

  const statusOptions = useMemo(
    () => [
      { value: "ALL", label: t("paymentMethods.statuses.ALL") },
      { value: "ACTIVE", label: t("paymentMethods.statuses.ACTIVE") },
      { value: "DISABLED", label: t("paymentMethods.statuses.DISABLED") },
      { value: "ARCHIVED", label: t("paymentMethods.statuses.ARCHIVED") },
    ],
    [t],
  );

  const cityOptions = useMemo(() => {
    const known = citiesQuery.data?.data ?? currentRows;
    return extractDistinctMethodCities(known, list.filters.city).map((city) => ({
      value: city,
      label: city,
    }));
  }, [citiesQuery.data?.data, currentRows, list.filters.city]);

  const handleMove = (method: DynamicPaymentMethod, direction: -1 | 1) => {
    const liveRows = currentRows.filter((r) => !r.isArchived);
    const idx = liveRows.findIndex((r) => r.id === method.id);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= liveRows.length) return;

    const next = [...liveRows];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);

    const run = () => {
      void reorderMethods.mutateAsync(next.map((r) => r.id));
      const localizedName = pick(method, "name") || method.nameEn;
      setReorderAnnouncement(
        t("paymentMethods.reorderStatus", {
          name: localizedName,
          position: String(targetIdx + 1),
          total: String(next.length),
        }),
      );
    };

    const docWithVt =
      typeof document !== "undefined"
        ? (document as Document & { startViewTransition?: (cb: () => void) => void })
        : null;
    if (docWithVt?.startViewTransition) {
      docWithVt.startViewTransition(run);
    } else {
      run();
    }
  };

  const columns = useMemo<ColumnDef<DynamicPaymentMethod, unknown>[]>(
    () => [
      {
        id: "sortOrder",
        accessorKey: "sortOrder",
        header: t("common.sortOrder"),
        cell: ({ row }) => {
          const m = row.original;
          const liveRows = currentRows.filter((r) => !r.isArchived);
          const liveIndex = liveRows.findIndex((r) => r.id === m.id);
          const localizedName = pick(m, "name") || m.nameEn;

          return (
            <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
              <span className="w-6 text-center font-mono text-xs text-muted-foreground">
                {f.number(m.sortOrder)}
              </span>
              {canInlineReorder && !m.isArchived && liveRows.length > 1 && (
                <div className="flex items-center gap-0.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={liveIndex <= 0 || reorderMethods.isPending}
                    aria-label={t("paymentMethods.moveUp", { name: localizedName })}
                    title={t("paymentMethods.moveUp", { name: localizedName })}
                    onClick={() => handleMove(m, -1)}
                  >
                    <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={liveIndex < 0 || liveIndex >= liveRows.length - 1 || reorderMethods.isPending}
                    aria-label={t("paymentMethods.moveDown", { name: localizedName })}
                    title={t("paymentMethods.moveDown", { name: localizedName })}
                    onClick={() => handleMove(m, 1)}
                  >
                    <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                  </Button>
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "nameEn",
        accessorKey: "nameEn",
        header: t("paymentMethods.columns.method"),
        cell: ({ row }) => {
          const m = row.original;
          const primary = pick(m, "name") || m.nameEn;
          const secondary = locale === "ar" ? m.nameEn : m.nameAr;
          const provider = pick(m, "providerName");
          return (
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/40">
                <MediaImage
                  src={m.logoUrl}
                  alt={primary}
                  className="h-full w-full object-contain p-1"
                  fallback={<Landmark className="h-4 w-4 text-primary" aria-hidden />}
                />
              </div>
              <div className="min-w-0 max-w-[230px] space-y-0.5">
                <p className="truncate font-medium text-foreground">{primary}</p>
                {secondary && secondary !== primary && (
                  <p className="truncate text-xs text-muted-foreground" dir={locale === "ar" ? "ltr" : "rtl"}>
                    {secondary}
                  </p>
                )}
                {provider && <p className="truncate text-[11px] text-primary/90">{provider}</p>}
              </div>
            </div>
          );
        },
      },
      {
        id: "type",
        accessorKey: "type",
        header: t("paymentMethods.columns.type"),
        cell: ({ row }) => (
          <Badge variant="outline">{t(`paymentMethods.types.${row.original.type}`)}</Badge>
        ),
      },
      {
        id: "account",
        header: t("paymentMethods.columns.account"),
        enableSorting: false,
        cell: ({ row }) => {
          const m = row.original;
          const account = primaryMethodAccount(m);
          if (!m.beneficiaryName && !account) {
            return <span className="text-xs text-muted-foreground">—</span>;
          }
          return (
            <div className="max-w-[190px] space-y-0.5 text-xs">
              {m.beneficiaryName && <p className="truncate font-medium">{m.beneficiaryName}</p>}
              {account && (
                <p className="truncate font-mono text-muted-foreground" dir="ltr">
                  {account}
                </p>
              )}
            </div>
          );
        },
      },
      {
        id: "fee",
        header: t("paymentMethods.columns.fee"),
        enableSorting: false,
        cell: ({ row }) => {
          const m = row.original;
          return (
            <span className="whitespace-nowrap text-xs font-medium">
              {formatFeeSummary(m.feeType, m.feeValue, t("paymentMethods.freeFee"))}
            </span>
          );
        },
      },
      {
        id: "scope",
        header: t("paymentMethods.columns.availability"),
        enableSorting: false,
        cell: ({ row }) => {
          const m = row.original;
          return (
            <div className="space-y-1">
              <Badge variant={m.isCustomerAvailable ? "success" : "muted"}>
                {m.isCustomerAvailable ? (
                  <>
                    <CheckCircle2 className="h-3 w-3" aria-hidden />
                    {t("paymentMethods.customerAvailableShort")}
                  </>
                ) : (
                  <>
                    <XCircle className="h-3 w-3" aria-hidden />
                    {t("paymentMethods.customerHiddenShort")}
                  </>
                )}
              </Badge>
              <p className="text-[11px] text-muted-foreground">
                {m.availableCities.length > 0
                  ? t("paymentMethods.citiesCount", { count: String(m.availableCities.length) })
                  : t("paymentMethods.allCitiesLabel")}
              </p>
            </div>
          );
        },
      },
      {
        id: "status",
        header: t("common.status"),
        enableSorting: false,
        cell: ({ row }) => {
          const m = row.original;
          const localizedName = pick(m, "name") || m.nameEn;
          if (m.isArchived) {
            return <StatusBadge status="ARCHIVED" label={t("paymentMethods.statuses.ARCHIVED")} />;
          }
          return (
            <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
              <StatusBadge
                status={m.isActive ? "ACTIVE" : "INACTIVE"}
                label={m.isActive ? t("paymentMethods.statuses.ACTIVE") : t("paymentMethods.statuses.DISABLED")}
              />
              {canUpdate && (
                <Switch
                  checked={m.isActive}
                  disabled={toggleStatus.isPending}
                  aria-label={t("paymentMethods.toggleMethod", { name: localizedName })}
                  onCheckedChange={(checked) => {
                    if (!checked) {
                      ask({
                        title: t("paymentMethods.disableTitle"),
                        description: t("paymentMethods.disableBody", { name: localizedName }),
                        confirmLabel: t("paymentMethods.disableConfirm"),
                        destructive: true,
                        action: () => toggleStatus.mutateAsync({ id: m.id, isActive: false }),
                      });
                    } else {
                      void toggleStatus.mutateAsync({ id: m.id, isActive: true });
                    }
                  }}
                />
              )}
            </div>
          );
        },
      },
      {
        id: "actions",
        header: t("common.actions"),
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const m = row.original;
          const localizedName = pick(m, "name") || m.nameEn;

          const handleDelete = () => {
            ask({
              title: m.canHardDelete
                ? t("paymentMethods.deletePermanentTitle")
                : t("paymentMethods.archiveTitle"),
              description: m.canHardDelete
                ? t("paymentMethods.deletePermanentBody", { name: localizedName })
                : t("paymentMethods.archiveBody", {
                    name: localizedName,
                    orders: f.number(m.ordersCount),
                    payments: f.number(m.paymentsCount),
                  }),
              confirmLabel: m.canHardDelete ? t("common.delete") : t("paymentMethods.archiveConfirm"),
              destructive: true,
              action: () => deleteMethod.mutateAsync(m.id),
            });
          };

          const handleRestore = () => {
            ask({
              title: t("paymentMethods.restoreTitle"),
              description: t("paymentMethods.restoreBody", { name: localizedName }),
              confirmLabel: t("paymentMethods.restoreAction"),
              action: () => restoreMethod.mutateAsync({ id: m.id, activate: true }),
            });
          };

          return (
            <div
              className="flex items-center justify-end gap-1"
              onClick={(e) => e.stopPropagation()}
            >
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`${t("common.view")} ${localizedName}`}
                title={t("common.view")}
                onClick={() => setViewingMethod(m)}
              >
                <Eye className="h-4 w-4" aria-hidden />
              </Button>

              {canUpdate && !m.isArchived && (
                <Button asChild variant="ghost" size="icon-sm">
                  <Link
                    href={`/payment-methods/${m.id}/edit`}
                    aria-label={`${t("common.edit")} ${localizedName}`}
                    title={t("common.edit")}
                  >
                    <Pencil className="h-4 w-4" aria-hidden />
                  </Link>
                </Button>
              )}

              {canUpdate && m.isArchived && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={restoreMethod.isPending}
                  aria-label={`${t("paymentMethods.restoreAction")} ${localizedName}`}
                  title={t("paymentMethods.restoreAction")}
                  onClick={handleRestore}
                >
                  <RotateCcw className="h-4 w-4 text-primary" aria-hidden />
                </Button>
              )}

              {canDelete && !m.isArchived && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={deleteMethod.isPending}
                  aria-label={`${t("common.delete")} ${localizedName}`}
                  title={t("common.delete")}
                  onClick={handleDelete}
                >
                  <Trash2 className="h-4 w-4 text-destructive" aria-hidden />
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      t,
      locale,
      pick,
      f,
      currentRows,
      canInlineReorder,
      canUpdate,
      canDelete,
      toggleStatus.isPending,
      restoreMethod.isPending,
      reorderMethods.isPending,
      deleteMethod.isPending,
    ],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("paymentMethods.title")}
        description={t("paymentMethods.subtitle")}
        actions={
          <Can permission="payment_methods:create">
            <Button asChild>
              <Link href="/payment-methods/new">
                <Plus aria-hidden />
                {t("paymentMethods.add")}
              </Link>
            </Button>
          </Can>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label={t("paymentMethods.stats.available")}
          value={summary.isLoading ? "…" : f.number(summary.active)}
          icon={CheckCircle2}
          tone="success"
        />
        <StatCard
          label={t("paymentMethods.stats.disabled")}
          value={summary.isLoading ? "…" : f.number(summary.disabled)}
          icon={XCircle}
        />
        <StatCard
          label={t("paymentMethods.stats.archived")}
          value={summary.isLoading ? "…" : f.number(summary.archived)}
          icon={Archive}
        />
        <StatCard
          label={t("paymentMethods.stats.total")}
          value={summary.isLoading ? "…" : f.number(summary.totalLive)}
          icon={CreditCard}
          tone="primary"
        />
      </div>

      <div className="flex items-start gap-3 rounded-card border border-primary/20 bg-primary/5 px-4 py-3 text-sm">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
        <div className="space-y-0.5">
          <p className="font-medium text-foreground">{t("paymentMethods.rulesBannerTitle")}</p>
          <p className="text-xs text-muted-foreground">{t("paymentMethods.rulesBannerBody")}</p>
        </div>
      </div>

      {/* Single visually hidden polite status live region for reorder announcements */}
      <p role="status" className="sr-only">
        {reorderAnnouncement}
      </p>

      <div
        ref={tableContainerRef}
        tabIndex={0}
        role="region"
        aria-label={t("paymentMethods.title")}
        className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <DataTable
          columns={columns}
          data={methodsQuery.data?.data}
          meta={methodsQuery.data?.meta}
          isLoading={methodsQuery.isLoading}
          isError={methodsQuery.isError}
          error={methodsQuery.error}
          onRetry={() => void methodsQuery.refetch()}
          page={list.page}
          onPageChange={list.setPage}
          limit={list.limit}
          onLimitChange={list.setLimit}
          sorting={list.sorting}
          onSortingChange={list.setSorting}
          search={list.search}
          onSearchChange={list.setSearch}
          searchPlaceholder={t("paymentMethods.searchPlaceholder")}
          activeFilterCount={list.activeFilterCount}
          onResetFilters={list.resetFilters}
          onRowClick={(m) => setViewingMethod(m)}
          emptyTitle={t("paymentMethods.emptyTitle")}
          filters={
            <>
              <FilterSelect
                label={t("paymentMethods.columns.type")}
                value={list.filters.type}
                onChange={(v) => list.setFilter("type", v)}
                options={typeOptions}
              />
              <FilterSelect
                label={t("common.status")}
                value={list.filters.status}
                onChange={(v) => list.setFilter("status", v)}
                options={statusOptions}
              />
              {cityOptions.length > 0 && (
                <FilterSelect
                  label={t("common.city")}
                  value={list.filters.city}
                  onChange={(v) => list.setFilter("city", v)}
                  options={cityOptions}
                />
              )}
            </>
          }
        />
      </div>

      {dialog}

      <PaymentMethodViewDialog
        method={viewingMethod}
        open={viewingMethod !== null}
        onOpenChange={(open) => {
          if (!open) setViewingMethod(null);
        }}
        onEdit={(m) => router.push(`/payment-methods/${m.id}/edit`)}
        onRestore={(m) => void restoreMethod.mutateAsync({ id: m.id, activate: true })}
      />
    </div>
  );
}
