"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Clock,
  Home,
  Info,
  MapPin,
  Navigation,
  Pencil,
  Plus,
  Store,
  Truck,
} from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { usePermission } from "@/hooks/use-permission";
import { Can } from "@/components/layout/require-permission";
import type { DeliveryMethod, DeliverySettings } from "@/types/models";
import { Button } from "@/components/ui/button";
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Switch,
} from "@/components/ui/primitives";
import { PageHeader } from "@/components/shared/page-header";
import { MoneyText } from "@/components/shared/money";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/shared/states";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { sortDeliverySettings } from "./delivery-helpers";
import {
  useDeliverySettings,
  usePickupPointSummary,
  useToggleDeliveryMethodStatus,
} from "./use-delivery";
import { DeliveryMethodDialog } from "./delivery-method-dialog";

const METHOD_ICON: Record<DeliveryMethod, typeof Truck> = {
  HOME_DELIVERY: Home,
  PICKUP_POINT: Store,
  CUSTOM_LOCATION: Navigation,
};

export function DeliveryDashboardView() {
  const { t, locale, pick } = useT();
  const f = useFormat();
  const can = usePermission();
  const canUpdate = can("delivery:update");

  const settingsQuery = useDeliverySettings(true);
  const pickupSummary = usePickupPointSummary(true);
  const toggleStatus = useToggleDeliveryMethodStatus();
  const { ask, dialog } = useConfirm();
  const [editingMethod, setEditingMethod] = useState<DeliverySettings | null>(null);

  const settings = sortDeliverySettings(settingsQuery.data);

  const handleToggleMethod = (setting: DeliverySettings, nextEnabled: boolean) => {
    const localizedName =
      pick(setting, "name") || t(`delivery.methods.${setting.method}.title`);

    if (!nextEnabled) {
      ask({
        title: t("delivery.disableMethodTitle", { name: localizedName }),
        description: t("delivery.disableMethodBody"),
        confirmLabel: t("delivery.disableConfirm"),
        destructive: true,
        action: () =>
          toggleStatus.mutateAsync({
            method: setting.method,
            isEnabled: false,
          }),
      });
      return;
    }

    void toggleStatus.mutateAsync({
      method: setting.method,
      isEnabled: true,
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("delivery.title")}
        description={t("delivery.subtitle")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Can permission="delivery:create">
              <Button asChild variant="outline">
                <Link href="/delivery/pickup-points/new">
                  <Plus aria-hidden />
                  {t("delivery.pickupPoints.add")}
                </Link>
              </Button>
            </Can>
            <Button asChild>
              <Link href="/delivery/pickup-points">
                <MapPin aria-hidden />
                {t("delivery.managePickupPoints")}
                <ArrowRight className="rtl-flip h-4 w-4" aria-hidden />
              </Link>
            </Button>
          </div>
        }
      />

      {settingsQuery.isLoading ? (
        <PageSkeleton />
      ) : settingsQuery.isError ? (
        <ErrorState
          error={settingsQuery.error}
          onRetry={() => void settingsQuery.refetch()}
        />
      ) : settings.length === 0 ? (
        <EmptyState
          icon={Truck}
          title={t("delivery.noSettings")}
          description={t("delivery.subtitle")}
        />
      ) : (
        <>
          <Card className="border-primary/20 bg-primary/5">
            <CardContent className="flex items-start gap-3 p-4 text-sm">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
              <div className="space-y-1">
                <p className="font-semibold text-foreground">
                  {t("delivery.pricingRulesTitle")}
                </p>
                <p className="text-muted-foreground">
                  {t("delivery.pricingRulesBody")}
                </p>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {settings.map((setting) => {
              const Icon = METHOD_ICON[setting.method] ?? Truck;
              const primaryName =
                pick(setting, "name") || t(`delivery.methods.${setting.method}.title`);
              const secondaryName =
                locale === "ar" ? setting.nameEn : setting.nameAr;
              const description =
                pick(setting, "description") ||
                t(`delivery.methods.${setting.method}.subtitle`);

              return (
                <Card
                  key={setting.id}
                  data-testid={`delivery-method-card-${setting.method}`}
                  className="flex flex-col justify-between"
                >
                  <div>
                    <CardHeader className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                            <Icon className="h-5 w-5" aria-hidden />
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <CardTitle className="text-base">{primaryName}</CardTitle>
                              <Badge variant="muted">
                                {t(`delivery.methods.${setting.method}.badge`)}
                              </Badge>
                            </div>
                            {secondaryName && secondaryName !== primaryName && (
                              <p
                                className="mt-0.5 text-xs text-muted-foreground"
                                dir={locale === "ar" ? "ltr" : "rtl"}
                              >
                                {secondaryName}
                              </p>
                            )}
                          </div>
                        </div>

                        <Badge variant={setting.isEnabled ? "success" : "muted"}>
                          {setting.isEnabled
                            ? t("delivery.methodEnabled")
                            : t("delivery.methodDisabled")}
                        </Badge>
                      </div>
                      <CardDescription>{description}</CardDescription>
                    </CardHeader>

                    <CardContent className="space-y-4">
                      <div className="rounded-xl border border-border bg-muted/40 p-3.5">
                        <p className="text-xs font-medium text-muted-foreground">
                          {setting.method === "PICKUP_POINT"
                            ? t("delivery.defaultFeeLabel")
                            : t("delivery.feeLabel")}
                        </p>
                        <div className="mt-1 flex items-baseline justify-between gap-2">
                          <MoneyText
                            value={setting.fee}
                            currency="YER"
                            className="text-xl font-bold text-foreground"
                          />
                          <Badge variant="default">YER</Badge>
                        </div>
                        <p className="mt-1.5 text-xs text-muted-foreground">
                          {setting.method === "PICKUP_POINT"
                            ? t("delivery.defaultFeeHint")
                            : t("delivery.feeCurrencyHint")}
                        </p>
                      </div>

                      {setting.method === "PICKUP_POINT" && (
                        <div
                          data-testid="pickup-points-summary"
                          className="grid grid-cols-2 gap-2.5"
                        >
                          <div className="rounded-lg border border-border bg-card p-3">
                            <p className="text-xs text-muted-foreground">
                              {t("delivery.activePointsCount")}
                            </p>
                            <p className="mt-1 text-lg font-semibold text-success">
                              {pickupSummary.isLoading ? "…" : f.number(pickupSummary.active)}
                            </p>
                          </div>
                          <div className="rounded-lg border border-border bg-card p-3">
                            <p className="text-xs text-muted-foreground">
                              {t("delivery.inactivePointsCount")}
                            </p>
                            <p className="mt-1 text-lg font-semibold text-muted-foreground">
                              {pickupSummary.isLoading ? "…" : f.number(pickupSummary.inactive)}
                            </p>
                          </div>
                        </div>
                      )}

                      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden />
                        <span>
                          {t("delivery.lastUpdated")}: {f.dateTime(setting.updatedAt)}
                        </span>
                      </p>
                    </CardContent>
                  </div>

                  {(canUpdate || setting.method === "PICKUP_POINT") && (
                    <CardFooter className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                      <div className="flex items-center gap-2">
                        {canUpdate && (
                          <>
                            <Switch
                              checked={setting.isEnabled}
                              disabled={toggleStatus.isPending}
                              aria-label={t("delivery.toggleMethod", { name: primaryName })}
                              onCheckedChange={(checked) =>
                                handleToggleMethod(setting, checked)
                              }
                            />
                            <span className="text-xs font-medium text-muted-foreground">
                              {setting.isEnabled
                                ? t("delivery.methodEnabled")
                                : t("delivery.methodDisabled")}
                            </span>
                          </>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {setting.method === "PICKUP_POINT" && (
                          <>
                            <Can permission="delivery:create">
                              <Button asChild variant="outline" size="sm">
                                <Link href="/delivery/pickup-points/new">
                                  <Plus className="h-3.5 w-3.5" aria-hidden />
                                  {t("delivery.pickupPoints.add")}
                                </Link>
                              </Button>
                            </Can>
                            <Button asChild variant="secondary" size="sm">
                              <Link href="/delivery/pickup-points">
                                {t("delivery.managePickupPoints")}
                              </Link>
                            </Button>
                          </>
                        )}
                        {canUpdate && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setEditingMethod(setting)}
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden />
                            {t("delivery.editSettings")}
                          </Button>
                        )}
                      </div>
                    </CardFooter>
                  )}
                </Card>
              );
            })}
          </div>
        </>
      )}

      {dialog}

      <DeliveryMethodDialog
        setting={editingMethod}
        open={editingMethod !== null}
        onOpenChange={(open) => {
          if (!open) setEditingMethod(null);
        }}
      />
    </div>
  );
}
