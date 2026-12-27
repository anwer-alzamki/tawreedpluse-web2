"use client";

import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";

/** Series colours come from CSS variables so light/dark themes stay in sync with the brand. */
export const SERIES = {
  primary: "var(--series-1)",
  blue: "var(--series-2)",
  green: "var(--series-3)",
  grid: "var(--chart-grid)",
  axis: "var(--chart-axis)",
};

export const PALETTE = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "#e9a23b", "#8b6fd6", "#5bb5c9", "#c46b8f", "#9aa0a6"];

export const axisProps = {
  tick: { fill: SERIES.axis, fontSize: 12 },
  tickLine: false,
  axisLine: false,
} as const;

/** "2026-01" or "2026-01-01" → localized "Jan 26". */
export function useMonthLabel() {
  const f = useFormat();
  return (period: string) => {
    const d = new Date(`${period.slice(0, 7)}-01T00:00:00`);
    return Number.isNaN(d.getTime()) ? period : f.shortDate(d, { month: "short", year: "2-digit" });
  };
}

interface TooltipEntry {
  name?: string | number;
  value?: number | string | Array<number | string>;
  color?: string;
  dataKey?: string | number;
}

/** Card-styled tooltip; money series are formatted as currency. */
export function ChartTooltip({
  active,
  payload,
  label,
  labelFormatter,
  moneyKeys = [],
}: {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: string | number;
  labelFormatter?: (l: string) => string;
  moneyKeys?: string[];
}) {
  const f = useFormat();
  const { dir } = useT();
  if (!active || !payload?.length) return null;
  return (
    <div dir={dir} className="min-w-[160px] rounded-btn border border-border bg-card px-3 py-2 text-xs shadow-elevated">
      {label !== undefined && <p className="mb-1.5 font-medium text-foreground">{labelFormatter ? labelFormatter(String(label)) : label}</p>}
      <ul className="space-y-1">
        {payload.map((p) => (
          <li key={String(p.dataKey ?? p.name)} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <span className="h-2 w-2 rounded-full" style={{ background: p.color }} aria-hidden />
              {p.name}
            </span>
            <span className="tabular font-medium text-foreground" dir="ltr">
              {moneyKeys.includes(String(p.dataKey)) ? f.money(Number(p.value ?? 0)) : f.number(Number(p.value ?? 0))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
