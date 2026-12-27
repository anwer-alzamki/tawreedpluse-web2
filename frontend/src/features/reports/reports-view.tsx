"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { subDays } from "date-fns";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BarChart3, Download, Info, Package, Receipt, ShoppingBag, TrendingUp, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { toDateInput, useFormat } from "@/lib/format";
import { usePermission } from "@/hooks/use-permission";
import {
  analyticsService,
  reportsService,
  revenueSeries,
  type ExpenseReport,
  type ProfitLoss,
  type SalesReport,
} from "@/services/analytics.service";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/menus";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { MoneyText } from "@/components/shared/money";
import { DateRangePicker, type DateRange } from "@/components/shared/date-range-picker";
import { CardSkeleton, EmptyState, ErrorState } from "@/components/shared/states";
import { Badge } from "@/components/ui/primitives";
import { ChartTooltip, PALETTE, SERIES, axisProps, useMonthLabel } from "./chart-kit";

type ReportKey = "profit-loss" | "expenses" | "sales";
const n = (v: unknown) => Number(v ?? 0) || 0;

function useCompactAxis() {
  const f = useFormat();
  return (v: number) => f.compact(v);
}

// ---------------------------------------------------------------- Profit & loss
function StatementLine({
  label,
  value,
  sign,
  total,
  hint,
  muted,
}: {
  label: string;
  value: unknown;
  sign?: "+" | "−";
  total?: boolean;
  hint?: string;
  muted?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 px-5 py-2.5 text-sm",
        total && "border-t border-border bg-accent/40 font-semibold",
        muted && "text-muted-foreground",
      )}
    >
      <span className="flex items-center gap-2">
        {sign && <span className="w-3 text-muted-foreground">{sign}</span>}
        <span className={cn(!sign && !total && "ps-5")}>{label}</span>
        {hint && <span className="text-xs font-normal text-muted-foreground">({hint})</span>}
      </span>
      <MoneyText value={n(value)} signed={total} className={total ? "text-base" : undefined} />
    </div>
  );
}

function ProfitLossTab({ data, range }: { data: ProfitLoss; range: { from?: string; to?: string } }) {
  const { t, pick, isRtl } = useT();
  const f = useFormat();
  const monthLabel = useMonthLabel();
  const compact = useCompactAxis();
  const revenue = useQuery({
    queryKey: ["reports", "revenue-vs-expenses", range],
    queryFn: () => analyticsService.revenue("month", range),
  });
  const series = revenueSeries(revenue.data).map((p) => ({ period: p.period, revenue: n(p.revenue), expenses: n(p.expenses), netProfit: n(p.netProfit) }));
  const pct = (v: unknown) => (v === undefined || v === null ? "—" : f.percent(n(v)));

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard index={0} label={t("reports.revenue")} value={<MoneyText value={data.revenue} />} icon={TrendingUp} />
        <StatCard index={1} label={t("reports.grossProfit")} value={<MoneyText value={data.grossProfit} />} icon={BarChart3} tone="info" hint={`${t("reports.grossMargin")}: ${pct(data.grossMargin)}`} />
        <StatCard index={2} label={t("reports.operatingExpenses")} value={<MoneyText value={data.operatingExpenses} />} icon={Wallet} tone="warning" />
        <StatCard
          index={3}
          label={t("reports.netProfit")}
          value={<MoneyText value={data.netProfit} signed />}
          icon={Receipt}
          tone={n(data.netProfit) < 0 ? "destructive" : "success"}
          hint={`${t("reports.netMargin")}: ${pct(data.netMargin)}`}
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.1fr_1fr]">
        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle>{t("reports.profitLoss")}</CardTitle>
            <CardDescription>
              {f.date(data.from ?? range.from)} – {f.date(data.to ?? range.to)} · {t("reports.ordersCount")}: {f.number(data.orderCount)}
            </CardDescription>
          </CardHeader>
          <div className="pb-2">
            <StatementLine label={t("reports.grossSales")} value={data.grossSales} />
            <StatementLine label={t("reports.discounts")} value={data.discounts} sign="−" />
            <StatementLine label={t("reports.netSales")} value={data.netSales} total />
            <StatementLine label={t("reports.shippingIncome")} value={data.shippingIncome} sign="+" />
            <StatementLine label={t("reports.revenue")} value={data.revenue} total />
            <StatementLine label={t("reports.cogs")} value={data.cogs} sign="−" />
            <StatementLine label={t("reports.grossProfit")} value={data.grossProfit} total hint={pct(data.grossMargin)} />
            <StatementLine label={t("reports.operatingExpenses")} value={data.operatingExpenses} sign="−" />
            <StatementLine label={t("reports.netProfit")} value={data.netProfit} total hint={pct(data.netMargin)} />
            <div className="mt-3 border-t border-dashed border-border pt-2">
              <StatementLine label={t("reports.vatCollected")} value={data.vatCollected} muted />
              <StatementLine label={t("reports.excludedPurchases")} value={data.excludedPurchases} muted />
              <StatementLine label={t("reports.refunds")} value={data.refunds} muted />
            </div>
          </div>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>{t("reports.revenueVsExpenses")}</CardTitle>
              <CardDescription>{t("reports.byMonth")}</CardDescription>
            </CardHeader>
            <CardContent>
              {revenue.isLoading ? (
                <div className="h-[260px] animate-pulse rounded-btn bg-muted" />
              ) : revenue.isError ? (
                <ErrorState error={revenue.error} onRetry={() => revenue.refetch()} />
              ) : series.length === 0 ? (
                <EmptyState icon={BarChart3} />
              ) : (
                <div className="h-[260px]" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid stroke={SERIES.grid} vertical={false} />
                      <XAxis dataKey="period" {...axisProps} tickFormatter={monthLabel} reversed={isRtl} />
                      <YAxis {...axisProps} tickFormatter={compact} width={48} orientation={isRtl ? "right" : "left"} />
                      <Tooltip content={<ChartTooltip labelFormatter={monthLabel} moneyKeys={["revenue", "expenses", "netProfit"]} />} cursor={{ fill: "rgb(var(--accent) / 0.5)" }} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Bar dataKey="revenue" name={t("reports.revenue")} fill={SERIES.primary} radius={[6, 6, 0, 0]} maxBarSize={28} />
                      <Bar dataKey="expenses" name={t("reports.operatingExpenses")} fill={SERIES.blue} radius={[6, 6, 0, 0]} maxBarSize={28} />
                      <Line dataKey="netProfit" name={t("reports.netProfit")} stroke={SERIES.green} strokeWidth={2} dot={false} type="monotone" />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("reports.byCategory")}</CardTitle>
              <CardDescription>{t("reports.expenseReport")}</CardDescription>
            </CardHeader>
            <CardContent>
              {(data.expensesByCategory ?? []).length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">{t("reports.noExpenses")}</p>
              ) : (
                <ul className="space-y-2">
                  {(data.expensesByCategory ?? []).map((c, i) => (
                    <li key={c.code ?? i} className="flex items-center justify-between gap-3 text-sm">
                      <span className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ background: PALETTE[i % PALETTE.length] }} aria-hidden />
                        {pick(c, "name") || c.code}
                        {c.excludeFromPnl && <Badge variant="violet">{t("reports.excluded")}</Badge>}
                      </span>
                      <MoneyText value={c.amount} className={c.excludeFromPnl ? "text-muted-foreground" : "font-medium"} />
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <Card>
        <CardHeader className="flex-row items-center gap-2 space-y-0">
          <Info className="h-4 w-4 text-primary" aria-hidden />
          <CardTitle>{t("reports.definitions")}</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="list-disc space-y-1.5 ps-5 text-sm text-muted-foreground">
            <li>{t("reports.defRecognised")}</li>
            <li>{t("reports.defRevenue")}</li>
            <li>{t("reports.defCogs")}</li>
            <li>{t("reports.defOpex")}</li>
            <li>{t("suppliers.payableNote")}</li>
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- Expenses
function ExpensesTab({ data }: { data: ExpenseReport }) {
  const { t, pick, isRtl } = useT();
  const f = useFormat();
  const monthLabel = useMonthLabel();
  const compact = useCompactAxis();
  const byCategory = (data.byCategory ?? []).map((c, i) => ({ ...c, name: pick(c, "name") || c.code || "—", value: n(c.amount), color: PALETTE[i % PALETTE.length] }));
  const byMonth = (data.byMonth ?? []).map((m) => ({ period: m.period, operating: n(m.operating), excluded: Math.max(0, n(m.amount) - n(m.operating)) }));
  const total = n(data.total);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard index={0} label={t("reports.expensesTotal")} value={<MoneyText value={data.total} />} icon={Wallet} />
        <StatCard index={1} label={t("reports.operatingExpenses")} value={<MoneyText value={data.operatingTotal} />} icon={Receipt} tone="warning" />
        <StatCard index={2} label={t("reports.excludedPurchases")} value={<MoneyText value={data.excludedTotal} />} icon={Package} tone="info" hint={t("expenses.excludeHint")} />
      </div>

      {byCategory.length === 0 && byMonth.length === 0 ? (
        <Card>
          <EmptyState icon={Wallet} title={t("reports.noExpenses")} />
        </Card>
      ) : (
        <>
          <div className="grid gap-6 xl:grid-cols-[1fr_1.4fr]">
            <Card>
              <CardHeader>
                <CardTitle>{t("reports.byCategory")}</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-[260px]" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={byCategory} dataKey="value" nameKey="name" innerRadius="58%" outerRadius="88%" paddingAngle={2} stroke="none">
                        {byCategory.map((c) => (
                          <Cell key={c.name} fill={c.color} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(v: number) => f.money(v)} contentStyle={{ borderRadius: 12, borderColor: "rgb(var(--border))", background: "rgb(var(--card))", fontSize: 12 }} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>{t("reports.byMonth")}</CardTitle>
              </CardHeader>
              <CardContent>
                {byMonth.length === 0 ? (
                  <EmptyState icon={BarChart3} />
                ) : (
                  <div className="h-[260px]" dir="ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={byMonth} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid stroke={SERIES.grid} vertical={false} />
                        <XAxis dataKey="period" {...axisProps} tickFormatter={monthLabel} reversed={isRtl} />
                        <YAxis {...axisProps} tickFormatter={compact} width={48} orientation={isRtl ? "right" : "left"} />
                        <Tooltip content={<ChartTooltip labelFormatter={monthLabel} moneyKeys={["operating", "excluded"]} />} cursor={{ fill: "rgb(var(--accent) / 0.5)" }} />
                        <Legend wrapperStyle={{ fontSize: 12 }} />
                        <Bar dataKey="operating" stackId="a" name={t("reports.operating")} fill={SERIES.primary} maxBarSize={32} />
                        <Bar dataKey="excluded" stackId="a" name={t("reports.excluded")} fill={SERIES.blue} radius={[6, 6, 0, 0]} maxBarSize={32} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{t("expenses.category")}</TableHead>
                    <TableHead>{t("reports.count")}</TableHead>
                    <TableHead>{t("common.amount")}</TableHead>
                    <TableHead>{t("reports.share")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {byCategory.map((c) => (
                    <TableRow key={c.name}>
                      <TableCell>
                        <span className="flex items-center gap-2">
                          <span className="h-2.5 w-2.5 rounded-full" style={{ background: c.color }} aria-hidden />
                          <span className="font-medium">{c.name}</span>
                          {c.excludeFromPnl && <Badge variant="violet">{t("reports.excluded")}</Badge>}
                        </span>
                      </TableCell>
                      <TableCell className="tabular">{f.number(c.count)}</TableCell>
                      <TableCell>
                        <MoneyText value={c.value} className="font-medium" />
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-24 overflow-hidden rounded-full bg-muted">
                            <div className="h-full rounded-full bg-primary" style={{ width: `${total ? (c.value / total) * 100 : 0}%` }} />
                          </div>
                          <span className="tabular text-xs text-muted-foreground">{f.percent(total ? (c.value / total) * 100 : 0)}</span>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Sales
function SalesTab({ data }: { data: SalesReport }) {
  const { t, locale, pick, isRtl } = useT();
  const f = useFormat();
  const monthLabel = useMonthLabel();
  const compact = useCompactAxis();
  const byMonth = (data.byMonth ?? []).map((m) => ({ period: m.period, revenue: n(m.revenue), orders: n(m.orders) }));
  const methods = data.byPaymentMethod ?? [];
  const methodTotal = methods.reduce((s, m) => s + n(m.revenue), 0);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard index={0} label={t("reports.revenue")} value={<MoneyText value={data.revenue} />} icon={TrendingUp} hint={`${t("reports.netSales")}: ${f.money(n(data.netSales))}`} />
        <StatCard index={1} label={t("reports.ordersCount")} value={f.number(data.orderCount)} icon={ShoppingBag} tone="info" />
        <StatCard index={2} label={t("reports.unitsSold")} value={f.number(data.unitsSold)} icon={Package} tone="success" />
        <StatCard index={3} label={t("reports.aov")} value={<MoneyText value={data.averageOrderValue} />} icon={Receipt} tone="warning" />
      </div>

      {n(data.orderCount) === 0 && byMonth.length === 0 ? (
        <Card>
          <EmptyState icon={ShoppingBag} title={t("reports.noSales")} description={t("reports.defRecognised")} />
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>{t("reports.byMonth")}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-[280px]" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={byMonth} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke={SERIES.grid} vertical={false} />
                    <XAxis dataKey="period" {...axisProps} tickFormatter={monthLabel} reversed={isRtl} />
                    <YAxis yAxisId="money" {...axisProps} tickFormatter={compact} width={48} orientation={isRtl ? "right" : "left"} />
                    <YAxis yAxisId="count" {...axisProps} width={36} orientation={isRtl ? "left" : "right"} allowDecimals={false} />
                    <Tooltip content={<ChartTooltip labelFormatter={monthLabel} moneyKeys={["revenue"]} />} cursor={{ fill: "rgb(var(--accent) / 0.5)" }} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar yAxisId="money" dataKey="revenue" name={t("reports.revenue")} fill={SERIES.primary} radius={[6, 6, 0, 0]} maxBarSize={32} />
                    <Line yAxisId="count" dataKey="orders" name={t("reports.ordersCount")} stroke={SERIES.blue} strokeWidth={2} dot={{ r: 3 }} type="monotone" />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-6 xl:grid-cols-[1fr_1.4fr]">
            <Card>
              <CardHeader>
                <CardTitle>{t("reports.byPaymentMethod")}</CardTitle>
              </CardHeader>
              <CardContent>
                {methods.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">{t("common.noData")}</p>
                ) : (
                  <ul className="space-y-3">
                    {methods.map((m, i) => {
                      const share = methodTotal ? (n(m.revenue) / methodTotal) * 100 : 0;
                      const dynamicLabel = locale === "ar" ? m.nameAr || m.nameEn : m.nameEn || m.nameAr;
                      return (
                        <li key={m.code ?? m.method} className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-sm">
                            <span className="font-medium">{dynamicLabel || t(`paymentMethod.${m.method}`)}</span>
                            <span className="flex items-center gap-2">
                              <span className="text-xs text-muted-foreground">
                                {f.number(m.orders)} · {f.percent(share)}
                              </span>
                              <MoneyText value={m.revenue} className="font-medium" />
                            </span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-muted">
                            <div className="h-full rounded-full" style={{ width: `${share}%`, background: PALETTE[i % PALETTE.length] }} />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card className="overflow-hidden">
              <CardHeader>
                <CardTitle>{t("reports.topProducts")}</CardTitle>
              </CardHeader>
              {(data.topProducts ?? []).length === 0 ? (
                <p className="pb-6 text-center text-sm text-muted-foreground">{t("common.noData")}</p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead>#</TableHead>
                        <TableHead>{t("common.product")}</TableHead>
                        <TableHead>{t("reports.unitsSold")}</TableHead>
                        <TableHead>{t("reports.revenue")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(data.topProducts ?? []).map((p, i) => (
                        <TableRow key={p.productId ?? i}>
                          <TableCell className="tabular text-muted-foreground">{i + 1}</TableCell>
                          <TableCell>
                            <p className="font-medium">{pick(p, "name")}</p>
                            <p className="text-xs text-muted-foreground" dir="ltr">
                              {p.sku}
                            </p>
                          </TableCell>
                          <TableCell className="tabular">{f.number(p.quantity)}</TableCell>
                          <TableCell>
                            <MoneyText value={p.revenue} className="font-medium" />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Page
function ReportBody<T>({
  query,
  render,
}: {
  query: { data: T | undefined; isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  render: (d: T) => React.ReactNode;
}) {
  if (query.isLoading)
    return (
      <div className="grid gap-4 lg:grid-cols-2">
        <CardSkeleton rows={6} />
        <CardSkeleton rows={6} />
      </div>
    );
  if (query.isError || !query.data)
    return (
      <Card>
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      </Card>
    );
  return <>{render(query.data)}</>;
}

export function ReportsView() {
  const { t } = useT();
  const can = usePermission();
  const [tab, setTab] = useState<ReportKey>("profit-loss");
  const [range, setRange] = useState<DateRange>(() => ({ from: toDateInput(subDays(new Date(), 89)), to: toDateInput(new Date()) }));
  const [exporting, setExporting] = useState(false);
  const q = useMemo(() => ({ from: range.from, to: range.to }), [range]);

  const pl = useQuery({ queryKey: ["reports", "profit-loss", q], queryFn: () => reportsService.profitLoss(q), enabled: tab === "profit-loss" });
  const expenses = useQuery({ queryKey: ["reports", "expenses", q], queryFn: () => reportsService.expenses(q), enabled: tab === "expenses" });
  const sales = useQuery({ queryKey: ["reports", "sales", q], queryFn: () => reportsService.sales(q), enabled: tab === "sales" });

  async function doExport(format: "csv" | "xlsx") {
    setExporting(true);
    try {
      await reportsService.export(tab, q, format);
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <PageHeader
        title={t("reports.title")}
        description={t("reports.subtitle")}
        actions={
          <>
            <DateRangePicker value={range} onChange={(r) => setRange(r.from || r.to ? r : range)} allowClear={false} />
            {can("reports:export") && (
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
          </>
        }
      />
      <Tabs value={tab} onValueChange={(v) => setTab(v as ReportKey)}>
        <TabsList>
          <TabsTrigger value="profit-loss">
            <TrendingUp /> {t("reports.profitLoss")}
          </TabsTrigger>
          <TabsTrigger value="expenses">
            <Wallet /> {t("reports.expenseReport")}
          </TabsTrigger>
          <TabsTrigger value="sales">
            <ShoppingBag /> {t("reports.salesReport")}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="profit-loss">
          <ReportBody query={pl} render={(d) => <ProfitLossTab data={d} range={q} />} />
        </TabsContent>
        <TabsContent value="expenses">
          <ReportBody query={expenses} render={(d) => <ExpensesTab data={d} />} />
        </TabsContent>
        <TabsContent value="sales">
          <ReportBody query={sales} render={(d) => <SalesTab data={d} />} />
        </TabsContent>
      </Tabs>
    </>
  );
}
