"use client";

import { useEffect, useState } from "react";
import { usePreferences } from "@/store/preferences-store";

export interface ChartTheme {
  series1: string;
  series2: string;
  series3: string;
  grid: string;
  axis: string;
}

const LIGHT: ChartTheme = { series1: "#d96b96", series2: "#2a78d6", series3: "#1baf7a", grid: "#f1dce4", axis: "#8b7b83" };

/** Chart colours come from the CSS variables in globals.css so they follow light/dark mode. */
export function useChartTheme(): ChartTheme {
  const theme = usePreferences((s) => s.theme);
  const [colors, setColors] = useState<ChartTheme>(LIGHT);
  useEffect(() => {
    const cs = getComputedStyle(document.documentElement);
    const read = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
    setColors({
      series1: read("--series-1", LIGHT.series1),
      series2: read("--series-2", LIGHT.series2),
      series3: read("--series-3", LIGHT.series3),
      grid: read("--chart-grid", LIGHT.grid),
      axis: read("--chart-axis", LIGHT.axis),
    });
  }, [theme]);
  return colors;
}

/** Fixed order-status palette (matches the StatusBadge tones). */
export const STATUS_COLORS: Record<string, string> = {
  PENDING: "#E9A23B",
  CONFIRMED: "#2a78d6",
  PROCESSING: "#7c6bd6",
  SHIPPED: "#d96b96",
  DELIVERED: "#1baf7a",
  CANCELLED: "#dc5b68",
  RETURNED: "#8b7b83",
};

export const tooltipStyle: React.CSSProperties = {
  background: "rgb(var(--card))",
  border: "1px solid rgb(var(--border))",
  borderRadius: 12,
  boxShadow: "0 10px 30px -5px rgba(217, 107, 150, 0.15)",
  color: "rgb(var(--foreground))",
  fontSize: 12,
  padding: "8px 12px",
};

/** Parse "YYYY-MM-DD" bucket starts as local dates (avoids a timezone shift to the previous day). */
export function parsePeriod(p: string): Date | null {
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(p) ? `${p}T00:00:00` : p);
  return Number.isNaN(d.getTime()) ? null : d;
}
