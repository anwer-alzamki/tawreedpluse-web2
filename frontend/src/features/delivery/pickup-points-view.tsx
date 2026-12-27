"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import {
  CheckCircle2,
  Eye,
  MapPin,
  Pencil,
  Plus,
  Power,
  Store,
  Trash2,
  XCircle,
} from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { useDebounce } from "@/hooks/use-debounce";
import { useListParams } from "@/hooks/use-list-params";
import { usePermission } from "@/hooks/use-permission";
import type { PickupPoint } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/primitives";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { DataTable, FilterSelect } from "@/components/shared/data-table";
import { MoneyText } from "@/components/shared/money";
import { ActiveBadge } from "@/components/shared/status-badge";
import { Can } from "@/components/layout/require-permission";
import { useConfirm } from "@/components/shared/confirm-dialog";
import {
  extractDistinctCities,
  getPickupPointFeeInfo,
} from "./delivery-helpers";
import {
  useDeletePickupPoint,
  useDeliverySettings,
  usePickupPointCities,
  usePickupPoints,
  usePickupPointSummary,
  useTogglePickupPointStatus,
} from "./use-delivery";
import { PickupPointViewDialog } from "./pickup-point-dialog";

export function PickupPointsView() {
  const { t, locale, pick } = useT();
  const f = useFormat();
  const router = useRouter();
  const can = usePermission();
  const canUpdate = can("delivery:update");
  const canDelete = can("delivery:delete");

  const list = useListParams({
    limit: 15,
    sorting: [{ id: "sortOrder", desc: false }],
    filters: { city: undefined, isActive: undefined },
  });
  const debouncedSearch = useDebounce(list.search, 300);

  const settingsQuery = useDeliverySettings(true);
  const summary = usePickupPointSummary(true);
  const citiesQuery = usePickupPointCities(true);
  const pointsQuery = usePickupPoints({
    ...list.query,
    search: debouncedSearch || undefined,
  });

  const toggleStatus = useTogglePickupPointStatus();
  const deletePoint = useDeletePickupPoint();
  const { ask, dialog } = useConfirm();

  const [viewingPoint, setViewingPoint] = useState<PickupPoint | null>(null);

  const defaultPickupFee = useMemo(() => {
    return (
      settingsQuery.data?.find((s) => s.method === "PICKUP_POINT")?.fee ?? "0.00"
    );
  }, [settingsQuery.data]);

  const cityOptions = useMemo(() => {
    const knownPoints =
      citiesQuery.data?.data ?? pointsQuery.data?.data ?? [];
    return extractDistinctCities(knownPoints, list.filters.city).map((city) => ({
      value: city,
      label: city,
    }));
  }, [citiesQuery.data?.data, pointsQuery.data?.data, list.filters.city]);

  const statusOptions = useMemo(
    () => [
      { value: "true", label: t("delivery.pickupPoints.active") },
      { value: "false", label: t("delivery.pickupPoints.inactive") },
    ],
    [t],
  );

  const columns = useMemo<ColumnDef<PickupPoint, unknown>[]>(
    () => [
      {
        id: "nameEn",
        accessorKey: "nameEn",
        header: t("delivery.pickupPoints.columns.name"),
        cell: ({ row }) => {
          const point = row.original;
          const primary = pick(point, "name") || point.nameEn;
          const secondary = locale === "ar" ? point.nameEn : point.nameAr;
          return (
            <div className="max-w-[230px] space-y-0.5">
              <p className="font-medium text-foreground">{primary}</p>
              {secondary && secondary !== primary && (
                <p
                  className="text-xs text-muted-foreground"
                  dir={locale === "ar" ? "ltr" : "rtl"}
                >
                  {secondary}
                </p>
              )}
            </div>
          );
        },
      },
      {
        id: "city",
        accessorKey: "city",
        header: t("delivery.pickupPoints.columns.location"),
        cell: ({ row }) => {
          const point = row.original;
          return (
            <div className="space-y-0.5">
              <p className="font-medium">{point.city}</p>
              <p className="text-xs text-muted-foreground">{point.area}</p>
            </div>
          );
        },
      },
      {
        id: "fullAddress",
        header: t("delivery.pickupPoints.columns.address"),
        enableSorting: false,
        cell: ({ row }) => {
          const point = row.original;
          return (
            <div className="max-w-[240px] space-y-0.5">
              <p className="line-clamp-2 text-sm">{point.fullAddress}</p>
              {point.latitude !== null &&
                point.latitude !== undefined &&
                point.longitude !== null &&
                point.longitude !== undefined && (
                  <p className="font-mono text-[11px] text-muted-foreground" dir="ltr">
                    {point.latitude}, {point.longitude}
                  </p>
                )}
            </div>
          );
        },
      },
      {
        id: "contactPhone",
        header: t("delivery.pickupPoints.columns.phone"),
        enableSorting: false,
        cell: ({ row }) => (
          <span className="whitespace-nowrap font-mono text-xs" dir="ltr">
            {row.original.contactPhone}
          </span>
        ),
      },
      {
        id: "fee",
        header: t("delivery.pickupPoints.columns.fee"),
        enableSorting: false,
        cell: ({ row }) => {
          const feeInfo = getPickupPointFeeInfo(row.original, defaultPickupFee);
          return (
            <div className="space-y-1">
              <MoneyText
                value={feeInfo.feeAmount}
                currency="YER"
                className="font-semibold"
              />
              <div>
                <Badge variant={feeInfo.usesIndividualFee ? "info" : "muted"}>
                  {feeInfo.usesIndividualFee
                    ? t("delivery.pickupPoints.individualFeeBadge")
                    : t("delivery.pickupPoints.defaultFeeBadge")}
                </Badge>
              </div>
            </div>
          );
        },
      },
      {
        id: "status",
        header: t("delivery.pickupPoints.columns.status"),
        enableSorting: false,
        cell: ({ row }) => <ActiveBadge active={row.original.isActive} />,
      },
      {
        id: "createdAt",
        accessorKey: "createdAt",
        header: t("delivery.pickupPoints.columns.updatedAt"),
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-xs text-muted-foreground">
            {f.dateTime(row.original.updatedAt)}
          </span>
        ),
      },
      {
        id: "actions",
        header: t("delivery.pickupPoints.columns.actions"),
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const point = row.original;
          const localizedName = pick(point, "name") || point.nameEn;

          const handleToggleActive = () => {
            if (point.isActive) {
              ask({
                title: t("delivery.pickupPoints.deactivateTitle"),
                description: t("delivery.pickupPoints.deactivateBody", {
                  name: localizedName,
                }),
                confirmLabel: t("delivery.pickupPoints.deactivateConfirm"),
                destructive: true,
                action: () =>
                  toggleStatus.mutateAsync({ id: point.id, isActive: false }),
              });
              return;
            }
            void toggleStatus.mutateAsync({ id: point.id, isActive: true });
          };

          const handleDelete = () => {
            ask({
              title: t("delivery.pickupPoints.deleteTitle"),
              description: t("delivery.pickupPoints.deleteBody", {
                name: localizedName,
              }),
              confirmLabel: t("common.delete"),
              destructive: true,
              action: () => deletePoint.mutateAsync(point.id),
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
                onClick={() => setViewingPoint(point)}
              >
                <Eye className="h-4 w-4" aria-hidden />
              </Button>

              {canUpdate && (
                <>
                  <Button
                    asChild
                    variant="ghost"
                    size="icon-sm"
                  >
                    <Link
                      href={`/delivery/pickup-points/${point.id}/edit`}
                      aria-label={`${t("common.edit")} ${localizedName}`}
                      title={t("common.edit")}
                    >
                      <Pencil className="h-4 w-4" aria-hidden />
                    </Link>
                  </Button>

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={toggleStatus.isPending}
                    aria-label={
                      point.isActive
                        ? `${t("delivery.pickupPoints.deactivateAction")} ${localizedName}`
                        : `${t("delivery.pickupPoints.activateAction")} ${localizedName}`
                    }
                    title={
                      point.isActive
                        ? t("delivery.pickupPoints.deactivateAction")
                        : t("delivery.pickupPoints.activateAction")
                    }
                    onClick={handleToggleActive}
                  >
                    <Power
                      className={
                        point.isActive
                          ? "h-4 w-4 text-warning"
                          : "h-4 w-4 text-success"
                      }
                      aria-hidden
                    />
                  </Button>
                </>
              )}

              {canDelete && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={deletePoint.isPending}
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
    [
      t,
      locale,
      pick,
      f,
      defaultPickupFee,
      canUpdate,
      canDelete,
      toggleStatus,
      deletePoint,
      ask,
    ],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        backHref="/delivery"
        title={t("delivery.pickupPoints.title")}
        description={t("delivery.pickupPoints.subtitle")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline">
              <Link href="/delivery">{t("delivery.backToDashboard")}</Link>
            </Button>
            <Can permission="delivery:create">
              <Button asChild>
                <Link href="/delivery/pickup-points/new">
                  <Plus aria-hidden />
                  {t("delivery.pickupPoints.add")}
                </Link>
              </Button>
            </Can>
          </div>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label={t("delivery.totalPointsCount")}
          value={summary.isLoading ? "…" : f.number(summary.total)}
          icon={MapPin}
        />
        <StatCard
          label={t("delivery.activePointsCount")}
          value={summary.isLoading ? "…" : f.number(summary.active)}
          icon={CheckCircle2}
          tone="success"
        />
        <StatCard
          label={t("delivery.inactivePointsCount")}
          value={summary.isLoading ? "…" : f.number(summary.inactive)}
          icon={XCircle}
        />
        <StatCard
          label={t("delivery.defaultFeeLabel")}
          value={<MoneyText value={defaultPickupFee} currency="YER" />}
          icon={Store}
          tone="primary"
        />
      </div>

      <DataTable
        columns={columns}
        data={pointsQuery.data?.data}
        meta={pointsQuery.data?.meta}
        isLoading={pointsQuery.isLoading}
        isError={pointsQuery.isError}
        error={pointsQuery.error}
        onRetry={() => void pointsQuery.refetch()}
        page={list.page}
        onPageChange={list.setPage}
        limit={list.limit}
        onLimitChange={list.setLimit}
        sorting={list.sorting}
        onSortingChange={list.setSorting}
        search={list.search}
        onSearchChange={list.setSearch}
        searchPlaceholder={t("delivery.pickupPoints.searchPlaceholder")}
        activeFilterCount={list.activeFilterCount}
        onResetFilters={list.resetFilters}
        onRowClick={(point) => setViewingPoint(point)}
        emptyTitle={t("delivery.pickupPoints.emptyTitle")}
        filters={
          <>
            <FilterSelect
              label={t("delivery.pickupPoints.fields.city")}
              value={list.filters.city}
              onChange={(v) => list.setFilter("city", v)}
              options={cityOptions}
            />
            <FilterSelect
              label={t("delivery.pickupPoints.columns.status")}
              value={list.filters.isActive}
              onChange={(v) => list.setFilter("isActive", v)}
              options={statusOptions}
            />
          </>
        }
      />

      {dialog}

      <PickupPointViewDialog
        point={viewingPoint}
        defaultPickupFee={defaultPickupFee}
        open={viewingPoint !== null}
        onOpenChange={(open) => {
          if (!open) setViewingPoint(null);
        }}
        onEdit={(point) => router.push(`/delivery/pickup-points/${point.id}/edit`)}
      />
    </div>
  );
}
