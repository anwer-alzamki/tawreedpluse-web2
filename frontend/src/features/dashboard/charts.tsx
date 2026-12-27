"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { toNumber } from "@/lib/utils";
import type { Granularity, RevenuePoint, TopCategory } from "@/services/analytics.service";
import { parsePeriod, STATUS_COLORS, tooltipStyle, useChartTheme } from "./chart-theme";

function usePeriodLabel(granularity: Granularity) {
  const f = useFormat();
  return (p: string) => {
    const d = parsePeriod(p);
    if (!d) return p;
    if (granularity === "year") return f.shortDate(d, { year: "numeric" });
    if (granularity === "month") return f.shortDate(d, { month: "short", year: "2-digit" });
    return f.shortDate(d, { month: "short", day: "numeric" });
  };
}

/** Revenue (and, for finance users, gross / net profit) over time. */
export function RevenueAreaChart({ data, granularity, showProfit }: { data: RevenuePoint[]; granularity: Granularity; showProfit: boolean }) {
  const { t, isRtl } = useT();
  const f = useFormat();
  const c = useChartTheme();
  const label = usePeriodLabel(granularity);
  const rows = data.map((p) => ({
    period: p.period,
    revenue: toNumber(p.revenue as string),
    grossProfit: toNumber(p.grossProfit as string),
    netProfit: toNumber(p.netProfit as string),
  }));
  return (
    <div className="h-72 w-full" dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={rows} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
          <defs>
            <linearGradient id="rev-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={c.series1} stopOpacity={0.28} />
              <stop offset="100%" stopColor={c.series1} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={c.grid} strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="period" tickFormatter={label} reversed={isRtl} tick={{ fill: c.axis, fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={16} />
          <YAxis
            orientation={isRtl ? "right" : "left"}
            tickFormatter={(v: number) => f.compact(v)}
            tick={{ fill: c.axis, fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={48}
          />
          <Tooltip
            contentStyle={tooltipStyle}
            labelFormatter={(v) => label(String(v))}
            formatter={(v: number, name: string) => [f.money(v), name]}
            cursor={{ stroke: c.grid }}
          />
          <Area type="monotone" dataKey="revenue" name={t("dashboard.revenue")} stroke={c.series1} strokeWidth={2.5} fill="url(#rev-fill)" />
          {showProfit && (
            <Area type="monotone" dataKey="grossProfit" name={t("dashboard.grossProfit")} stroke={c.series2} strokeWidth={2} fill="transparent" />
          )}
          {showProfit && (
            <Area type="monotone" dataKey="netProfit" name={t("dashboard.netProfit")} stroke={c.series3} strokeWidth={2} strokeDasharray="5 4" fill="transparent" />
          )}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ChartLegend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: i.color, opacity: i.dashed ? 0.7 : 1 }} aria-hidden />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

/** Vertical bars of a single metric per period (orders count, expenses). */
export function PeriodBarChart({
  data,
  dataKey,
  name,
  granularity,
  money,
  color,
}: {
  data: RevenuePoint[];
  dataKey: "orders" | "expenses" | "revenue";
  name: string;
  granularity: Granularity;
  money?: boolean;
  color?: string;
}) {
  const { isRtl } = useT();
  const f = useFormat();
  const c = useChartTheme();
  const label = usePeriodLabel(granularity);
  const rows = data.map((p) => ({ period: p.period, value: toNumber(p[dataKey] as string | number | undefined) }));
  return (
    <div className="h-64 w-full" dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
          <CartesianGrid stroke={c.grid} strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="period" tickFormatter={label} reversed={isRtl} tick={{ fill: c.axis, fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={12} />
          <YAxis
            orientation={isRtl ? "right" : "left"}
            allowDecimals={!!money}
            tickFormatter={(v: number) => f.compact(v)}
            tick={{ fill: c.axis, fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={44}
          />
          <Tooltip
            contentStyle={tooltipStyle}
            cursor={{ fill: c.grid, opacity: 0.4 }}
            labelFormatter={(v) => label(String(v))}
            formatter={(v: number) => [money ? f.money(v) : f.number(v), name]}
          />
          <Bar dataKey="value" name={name} fill={color ?? c.series1} radius={[6, 6, 0, 0]} maxBarSize={36} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Donut of order counts per status with an accessible legend. */
export function OrdersStatusDonut({ data }: { data: { status: string; count: number }[] }) {
  const { t } = useT();
  const f = useFormat();
  const rows = data.filter((d) => d.count > 0);
  const total = rows.reduce((n, d) => n + d.count, 0);
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row lg:flex-col">
      <div className="relative h-48 w-48 shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={rows} dataKey="count" nameKey="status" innerRadius="62%" outerRadius="100%" paddingAngle={2} stroke="none">
              {rows.map((r) => (
                <Cell key={r.status} fill={STATUS_COLORS[r.status] ?? "#8b7b83"} />
              ))}
            </Pie>
            <Tooltip contentStyle={tooltipStyle} formatter={(v: number, name: string) => [f.number(v), t(`status.${name}`)]} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-semibold tabular">{f.number(total)}</span>
          <span className="text-xs text-muted-foreground">{t("dashboard.orders")}</span>
        </div>
      </div>
      <ul className="w-full min-w-0 space-y-1.5 text-sm">
        {data.map((r) => (
          <li key={r.status} className="flex items-center justify-between gap-3">
            <span className="flex min-w-0 items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: STATUS_COLORS[r.status] ?? "#8b7b83" }} aria-hidden />
              <span className="truncate">{t(`status.${r.status}`)}</span>
            </span>
            <span className="shrink-0 tabular text-muted-foreground">
              {f.number(r.count)}
              {total > 0 && <span className="ms-1.5 text-xs">({f.percent((r.count / total) * 100, 0)})</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Horizontal bars of category revenue. */
export function CategoryBars({ data }: { data: TopCategory[] }) {
  const { pick } = useT();
  const f = useFormat();
  const c = useChartTheme();
  const max = Math.max(1, ...data.map((d) => toNumber(d.revenue as string)));
  const palette = [c.series1, c.series2, c.series3];
  return (
    <ul className="space-y-3.5">
      {data.map((d, i) => {
        const value = toNumber(d.revenue as string);
        return (
          <li key={d.categoryId ?? d.id ?? i} className="space-y-1.5">
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="truncate font-medium">{pick(d, "name")}</span>
              <span className="shrink-0 tabular text-muted-foreground" dir="ltr">
                {f.money(value)}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full" style={{ width: `${Math.max(2, (value / max) * 100)}%`, background: palette[i % palette.length] }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
