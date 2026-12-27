"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useIsFetching, useQuery, useQueryClient, keepPreviousData, type UseQueryResult } from "@tanstack/react-query";
import { startOfMonth, subDays, subMonths } from "date-fns";
import {
  AlertTriangle,
  Banknote,
  Boxes,
  ClipboardList,
  Clock,
  Package,
  PiggyBank,
  RefreshCw,
  ScrollText,
  ShoppingBag,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat, toDateInput } from "@/lib/format";
import { cn, initials, toNumber } from "@/lib/utils";
import { usePermission } from "@/hooks/use-permission";
import { useAuthStore } from "@/store/auth-store";
import { analyticsService, revenueSeries, type Granularity, type TopProduct } from "@/services/analytics.service";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, Card } from "@/components/ui/primitives";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { MoneyText } from "@/components/shared/money";
import { MediaImage } from "@/components/shared/media-image";
import { DateRangePicker, type DateRange } from "@/components/shared/date-range-picker";
import { NAV } from "@/components/layout/nav-config";
import { Widget, Segmented } from "./widget";
import { CategoryBars, ChartLegend, OrdersStatusDonut, PeriodBarChart, RevenueAreaChart } from "./charts";
import { useChartTheme } from "./chart-theme";

const ORDER_STATUSES = ["PENDING", "CONFIRMED", "PROCESSING", "SHIPPED", "DELIVERED", "CANCELLED", "RETURNED"];

function defaultRange(): DateRange {
  const now = new Date();
  return { from: toDateInput(subDays(now, 29)), to: toDateInput(now) };
}

/** Wraps a KPI card in a link when the user can open the related module. */
function KpiLink({ href, children }: { href?: string; children: React.ReactNode }) {
  if (!href) return <>{children}</>;
  return (
    <Link href={href} className="block rounded-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {children}
    </Link>
  );
}

function NoDashboardAccess() {
  const { t } = useT();
  const can = usePermission();
  const user = useAuthStore((s) => s.user);
  const links = NAV.flatMap((g) => g.items).filter((i) => i.href !== "/" && can(i.permission, "any"));
  return (
    <>
      <PageHeader title={t("dashboard.welcomeTitle", { name: user?.fullName ?? "" })} description={t("dashboard.welcomeBody")} />
      {links.length > 0 && (
        <Card className="p-5">
          <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-muted-foreground">{t("dashboard.quickLinks")}</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {links.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className="flex items-center gap-3 rounded-btn border border-border px-4 py-3 text-sm font-medium transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary-soft text-primary">
                  <l.icon className="h-4 w-4" aria-hidden />
                </span>
                {t(l.labelKey)}
              </Link>
            ))}
          </div>
        </Card>
      )}
    </>
  );
}

export function DashboardView() {
  const can = usePermission();
  if (!can("dashboard:view")) return <NoDashboardAccess />;
  return <Dashboard />;
}

function Dashboard() {
  const { t, pick } = useT();
  const f = useFormat();
  const can = usePermission();
  const qc = useQueryClient();
  const colors = useChartTheme();
  const [range, setRange] = useState<DateRange>(defaultRange);
  const [granularity, setGranularity] = useState<Granularity>("day");

  const perms = {
    orders: can("orders:view"),
    customers: can("customers:view"),
    products: can("products:view"),
    inventory: can("inventory:view"),
    audit: can("audit:view"),
    finance: can(["expenses:view", "reports:view"], "any"),
    reports: can("reports:view"),
    expenses: can("expenses:view"),
  };

  const q = { from: range.from, to: range.to };
  const twelveMonths = useMemo(() => {
    const now = new Date();
    return { from: toDateInput(startOfMonth(subMonths(now, 11))), to: toDateInput(now) };
  }, []);

  const overview = useQuery({ queryKey: ["analytics", "overview", q], queryFn: () => analyticsService.overview(q), placeholderData: keepPreviousData });
  const revenue = useQuery({
    queryKey: ["analytics", "revenue", granularity, q],
    queryFn: () => analyticsService.revenue(granularity, q),
    placeholderData: keepPreviousData,
  });
  const monthly = useQuery({
    queryKey: ["analytics", "revenue", "month", twelveMonths],
    queryFn: () => analyticsService.revenue("month", twelveMonths),
    enabled: perms.finance,
  });
  const orders = useQuery({
    queryKey: ["analytics", "orders", q],
    queryFn: () => analyticsService.orders(q),
    enabled: perms.orders,
    placeholderData: keepPreviousData,
  });
  const topProducts = useQuery({
    queryKey: ["analytics", "top-products", q],
    queryFn: () => analyticsService.topProducts({ ...q, limit: 5 }),
    placeholderData: keepPreviousData,
  });
  const topCategories = useQuery({
    queryKey: ["analytics", "top-categories", q],
    queryFn: () => analyticsService.topCategories({ ...q, limit: 6 }),
    placeholderData: keepPreviousData,
  });
  const inventory = useQuery({ queryKey: ["analytics", "inventory"], queryFn: analyticsService.inventory, enabled: perms.inventory });
  const recent = useQuery({
    queryKey: ["analytics", "recent"],
    queryFn: analyticsService.recent,
    enabled: perms.orders || perms.customers || perms.audit,
  });

  const fetching = useIsFetching({ queryKey: ["analytics"] }) > 0;
  const o = overview.data;
  const kpiLoading = overview.isLoading;

  const series = revenueSeries(revenue.data);
  const monthlySeries = revenueSeries(monthly.data);
  const statusRows = useMemo(() => {
    const map = new Map((orders.data?.byStatus ?? []).map((r) => [r.status, r.count]));
    return ORDER_STATUSES.map((status) => ({ status, count: map.get(status) ?? 0 }));
  }, [orders.data]);

  const net = toNumber(o?.netProfit);
  const kpis = [
    {
      show: true,
      label: t("dashboard.totalRevenue"),
      value: <MoneyText value={o?.totalRevenue} />,
      icon: Banknote,
      tone: "primary" as const,
      hint: t("dashboard.inRange"),
      href: perms.reports ? "/reports" : undefined,
    },
    {
      show: perms.orders,
      label: t("dashboard.totalOrders"),
      value: f.number(o?.totalOrders),
      icon: ShoppingBag,
      tone: "info" as const,
      hint: (
        <span>
          {t("dashboard.aov")}: <MoneyText value={o?.averageOrderValue} />
        </span>
      ),
      href: "/orders",
    },
    {
      show: perms.customers,
      label: t("dashboard.totalCustomers"),
      value: f.number(o?.totalCustomers),
      icon: Users,
      tone: "success" as const,
      hint: t("dashboard.newInRange", { count: f.number(o?.newCustomers) }),
      href: "/customers",
    },
    {
      show: perms.products,
      label: t("dashboard.totalProducts"),
      value: f.number(o?.totalProducts),
      icon: Package,
      tone: "primary" as const,
      hint: t("dashboard.outOfStockCount", { count: f.number(o?.outOfStockProducts) }),
      href: "/products",
    },
    {
      show: perms.orders,
      label: t("dashboard.pendingOrders"),
      value: f.number(o?.pendingOrders),
      icon: Clock,
      tone: "warning" as const,
      href: "/orders?status=PENDING",
    },
    {
      show: perms.inventory,
      label: t("dashboard.lowStock"),
      value: f.number(o?.lowStockProducts),
      icon: AlertTriangle,
      tone: "destructive" as const,
      hint: t("dashboard.outOfStockCount", { count: f.number(o?.outOfStockProducts) }),
      href: "/inventory",
    },
    {
      show: perms.finance,
      label: t("dashboard.totalExpenses"),
      value: <MoneyText value={o?.totalExpenses} />,
      icon: Wallet,
      tone: "warning" as const,
      hint: (
        <span>
          {t("dashboard.thisMonth")}: <MoneyText value={o?.monthlyExpenses} />
        </span>
      ),
      href: perms.expenses ? "/expenses" : undefined,
    },
    {
      show: perms.finance,
      label: t("dashboard.grossProfit"),
      value: <MoneyText value={o?.grossProfit} />,
      icon: TrendingUp,
      tone: "info" as const,
      hint: (
        <span>
          {t("dashboard.cogs")}: <MoneyText value={o?.cogs} />
        </span>
      ),
      href: perms.reports ? "/reports" : undefined,
    },
    {
      show: perms.finance,
      label: t("dashboard.netProfit"),
      value: <MoneyText value={o?.netProfit} signed />,
      icon: PiggyBank,
      tone: net < 0 ? ("destructive" as const) : ("success" as const),
      href: perms.reports ? "/reports" : undefined,
    },
  ].filter((k) => k.show);

  return (
    <>
      <PageHeader
        title={t("dashboard.title")}
        description={t("dashboard.subtitle")}
        actions={
          <>
            <DateRangePicker value={range} onChange={(v) => setRange(v.from || v.to ? v : defaultRange())} allowClear={false} />
            <Button variant="outline" onClick={() => void qc.invalidateQueries({ queryKey: ["analytics"] })} aria-label={t("dashboard.refresh")}>
              <RefreshCw className={cn(fetching && "animate-spin")} /> <span className="hidden sm:inline">{t("dashboard.refresh")}</span>
            </Button>
          </>
        }
      />

      {overview.isError && !o ? (
        <Card className="mb-6 flex flex-col items-center gap-3 p-6 text-center sm:flex-row sm:text-start" role="alert">
          <AlertTriangle className="h-6 w-6 shrink-0 text-destructive" aria-hidden />
          <p className="flex-1 text-sm text-muted-foreground">{t("common.errorBody")}</p>
          <Button variant="outline" size="sm" onClick={() => overview.refetch()}>
            <RefreshCw /> {t("common.retry")}
          </Button>
        </Card>
      ) : (
        <div className="mb-2 grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
          {kpis.map((k, i) => (
            <KpiLink key={k.label} href={k.href}>
              <StatCard label={k.label} value={k.value} icon={k.icon} tone={k.tone} hint={k.hint} loading={kpiLoading} index={i} />
            </KpiLink>
          ))}
        </div>
      )}
      <p className="mb-6 text-xs text-muted-foreground">{t("dashboard.recognisedNote")}</p>

      <div className="grid gap-4 lg:grid-cols-3">
        <Widget
          className="lg:col-span-2"
          title={t("dashboard.revenueAnalytics")}
          description={
            <ChartLegend
              items={[
                { label: t("dashboard.revenue"), color: colors.series1 },
                ...(perms.finance
                  ? [
                      { label: t("dashboard.grossProfit"), color: colors.series2 },
                      { label: t("dashboard.netProfit"), color: colors.series3, dashed: true },
                    ]
                  : []),
              ]}
            />
          }
          actions={
            <Segmented
              label={t("common.period")}
              value={granularity}
              onChange={setGranularity}
              options={[
                { value: "day", label: t("dashboard.day") },
                { value: "week", label: t("dashboard.week") },
                { value: "month", label: t("dashboard.month") },
              ]}
            />
          }
          query={revenue}
          skeleton="chart"
          isEmpty={(d) => revenueSeries(d).length === 0}
        >
          {() => <RevenueAreaChart data={series} granularity={granularity} showProfit={perms.finance} />}
        </Widget>

        {perms.orders ? (
          <Widget
            title={t("dashboard.ordersByStatus")}
            description={t("dashboard.allOrdersCount", { count: f.number(orders.data?.total ?? statusRows.reduce((n, r) => n + r.count, 0)) })}
            query={orders}
            skeleton="chart"
            isEmpty={(d) => (d.byStatus ?? []).every((r) => !r.count)}
            viewAllHref="/orders"
          >
            {() => <OrdersStatusDonut data={statusRows} />}
          </Widget>
        ) : (
          <TopProductsWidget query={topProducts} />
        )}

        {perms.orders && (
          <Widget
            className="lg:col-span-2"
            title={t("dashboard.salesStatistics")}
            description={t("dashboard.orders")}
            query={revenue}
            skeleton="chart"
            isEmpty={(d) => revenueSeries(d).every((p) => !toNumber(p.orders))}
          >
            {() => <PeriodBarChart data={series} dataKey="orders" name={t("dashboard.orders")} granularity={granularity} color={colors.series2} />}
          </Widget>
        )}

        {perms.orders && <TopProductsWidget query={topProducts} />}

        <Widget
          title={t("dashboard.bestCategories")}
          description={t("dashboard.inRange")}
          query={topCategories}
          isEmpty={(d) => d.length === 0}
          viewAllHref={can("categories:view") ? "/categories" : undefined}
        >
          {(d) => <CategoryBars data={d} />}
        </Widget>

        {perms.finance && (
          <Widget
            className="lg:col-span-2"
            title={t("dashboard.monthlyExpensesChart")}
            description={t("dashboard.last12Months")}
            query={monthly}
            skeleton="chart"
            isEmpty={(d) => revenueSeries(d).length === 0}
            viewAllHref={perms.expenses ? "/expenses" : undefined}
          >
            {() => <PeriodBarChart data={monthlySeries} dataKey="expenses" name={t("dashboard.expenses")} granularity="month" money color={colors.series1} />}
          </Widget>
        )}

        {perms.orders && (
          <Widget
            className="lg:col-span-2"
            title={t("dashboard.recentOrders")}
            query={recent}
            isEmpty={(d) => !d.orders?.length}
            viewAllHref="/orders"
            bodyClassName="px-0 pb-2"
          >
            {(d) => (
              <ul className="divide-y divide-border">
                {d.orders?.map((ord) => (
                  <li key={ord.id}>
                    <Link
                      href={`/orders/${ord.id}`}
                      className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 transition-colors hover:bg-accent/50 focus-visible:bg-accent focus-visible:outline-none"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium" dir="ltr" style={{ unicodeBidi: "isolate" }}>
                          {ord.orderNumber}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {ord.customer?.fullName ?? "—"} · {f.relative(ord.placedAt)}
                        </span>
                      </span>
                      <StatusBadge status={ord.status} />
                      <MoneyText value={ord.totalAmount} className="w-28 text-end font-medium" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Widget>
        )}

        {perms.inventory && (
          <Widget
            title={t("dashboard.lowStockAlerts")}
            description={
              inventory.data ? (
                <span>
                  {t("dashboard.stockValue")}: <MoneyText value={inventory.data.stockValue} />
                </span>
              ) : undefined
            }
            query={inventory}
            isEmpty={(d) => !d.lowStock?.length}
            emptyTitle={t("dashboard.noPending")}
            viewAllHref="/inventory"
            bodyClassName="px-0 pb-2"
          >
            {(d) => (
              <ul className="divide-y divide-border">
                {d.lowStock?.map((item) => (
                  <li key={`${item.productId}-${item.variantId ?? ""}`} className="flex items-center gap-3 px-5 py-2.5">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-btn border border-border bg-muted">
                      <MediaImage src={item.image} alt="" className="h-full w-full object-cover" fallback={<Boxes className="h-4 w-4 text-primary" aria-hidden />} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{pick(item, "name")}</p>
                      <p className="truncate text-xs text-muted-foreground" dir="ltr">
                        {item.sku}
                      </p>
                    </div>
                    <StatusBadge
                      status={item.stockStatus ?? (item.availableQuantity <= 0 ? "OUT_OF_STOCK" : "LOW_STOCK")}
                      label={t("dashboard.lowStockLeft", { count: f.number(Math.max(0, item.availableQuantity)) })}
                    />
                  </li>
                ))}
              </ul>
            )}
          </Widget>
        )}

        {perms.customers && (
          <Widget
            title={t("dashboard.recentCustomers")}
            query={recent}
            isEmpty={(d) => !d.customers?.length}
            viewAllHref="/customers"
            bodyClassName="px-0 pb-2"
          >
            {(d) => (
              <ul className="divide-y divide-border">
                {d.customers?.map((c) => (
                  <li key={c.id}>
                    <Link
                      href={`/customers/${c.id}`}
                      className="flex items-center gap-3 px-5 py-2.5 transition-colors hover:bg-accent/50 focus-visible:bg-accent focus-visible:outline-none"
                    >
                      <Avatar className="h-9 w-9">
                        <AvatarFallback>{initials(c.fullName)}</AvatarFallback>
                      </Avatar>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{c.fullName}</span>
                        <span className="block truncate text-xs text-muted-foreground">{f.relative(c.createdAt)}</span>
                      </span>
                      <span className="text-end text-xs text-muted-foreground">
                        <MoneyText value={c.totalSpend} className="block text-sm font-medium text-foreground" />
                        {t("dashboard.allOrdersCount", { count: f.number(c.orderCount) })}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Widget>
        )}

        {perms.audit && (
          <Widget
            className={cn(perms.customers ? "lg:col-span-2" : "lg:col-span-3")}
            title={t("dashboard.recentActivities")}
            query={recent}
            isEmpty={(d) => !d.activities?.length}
            emptyTitle={t("dashboard.noActivity")}
            viewAllHref="/audit-logs"
            bodyClassName="px-0 pb-2"
          >
            {(d) => (
              <ul className="divide-y divide-border">
                {d.activities?.map((a) => (
                  <li key={a.id} className="flex items-start gap-3 px-5 py-2.5">
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
                      <ScrollText className="h-4 w-4" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1 text-sm">
                      <p className="truncate">
                        <span className="font-medium">{a.user?.fullName ?? a.userEmail ?? t("orders.system")}</span>{" "}
                        <span className="text-muted-foreground">
                          {a.action.toLowerCase().replace(/_/g, " ")} · {a.entityType}
                        </span>
                      </p>
                      <p className="text-xs text-muted-foreground">{f.relative(a.createdAt)}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Widget>
        )}
      </div>
    </>
  );
}

function TopProductsWidget({ query }: { query: UseQueryResult<TopProduct[]> }) {
  const { t, pick } = useT();
  const f = useFormat();
  const can = usePermission();
  return (
    <Widget
      title={t("dashboard.bestSellers")}
      description={t("dashboard.inRange")}
      query={query}
      isEmpty={(d) => d.length === 0}
      viewAllHref={can("products:view") ? "/products" : undefined}
      bodyClassName="px-0 pb-2"
    >
      {(d) => (
        <ol className="divide-y divide-border">
          {d.map((p, i) => (
            <li key={p.productId ?? p.id ?? i} className="flex items-center gap-3 px-5 py-2.5">
              <span className="w-4 text-center text-xs font-semibold text-muted-foreground tabular">{i + 1}</span>
              <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-btn border border-border bg-muted">
                <MediaImage src={p.imageUrl} alt="" className="h-full w-full object-cover" fallback={<ClipboardList className="h-4 w-4 text-primary" aria-hidden />} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{pick(p, "name")}</p>
                <p className="text-xs text-muted-foreground">{t("dashboard.units", { count: f.number(p.quantity ?? p.unitsSold) })}</p>
              </div>
              <MoneyText value={p.revenue} className="text-sm font-medium" />
            </li>
          ))}
        </ol>
      )}
    </Widget>
  );
}
