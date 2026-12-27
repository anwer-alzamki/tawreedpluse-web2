"use client";

import { useState } from "react";
import { CalendarRange } from "lucide-react";
import { endOfMonth, startOfMonth, startOfYear, subDays, subMonths } from "date-fns";
import { useT } from "@/lib/i18n";
import { toDateInput, useFormat } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/primitives";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/menus";

export interface DateRange {
  from?: string; // yyyy-mm-dd
  to?: string; // yyyy-mm-dd
}

export function presetRanges() {
  const now = new Date();
  return [
    { key: "7d", en: "Last 7 days", ar: "آخر 7 أيام", from: subDays(now, 6), to: now },
    { key: "30d", en: "Last 30 days", ar: "آخر 30 يوماً", from: subDays(now, 29), to: now },
    { key: "mtd", en: "This month", ar: "هذا الشهر", from: startOfMonth(now), to: now },
    { key: "lm", en: "Last month", ar: "الشهر الماضي", from: startOfMonth(subMonths(now, 1)), to: endOfMonth(subMonths(now, 1)) },
    { key: "90d", en: "Last 90 days", ar: "آخر 90 يوماً", from: subDays(now, 89), to: now },
    { key: "ytd", en: "Year to date", ar: "منذ بداية العام", from: startOfYear(now), to: now },
  ];
}

export function DateRangePicker({
  value,
  onChange,
  allowClear = true,
  className,
}: {
  value: DateRange;
  onChange: (v: DateRange) => void;
  allowClear?: boolean;
  className?: string;
}) {
  const { t, locale } = useT();
  const f = useFormat();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange>(value);

  const label =
    value.from || value.to
      ? `${value.from ? f.date(value.from) : "…"} – ${value.to ? f.date(value.to) : "…"}`
      : t("orders.dateRange");

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setDraft(value);
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" className={className}>
          <CalendarRange className="text-muted-foreground" />
          <span className="truncate">{label}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[320px] space-y-4">
        <div className="grid grid-cols-2 gap-2">
          {presetRanges().map((p) => (
            <Button
              key={p.key}
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                const v = { from: toDateInput(p.from), to: toDateInput(p.to) };
                onChange(v);
                setOpen(false);
              }}
            >
              {locale === "ar" ? p.ar : p.en}
            </Button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="dr-from">{t("common.from")}</Label>
            <Input id="dr-from" type="date" value={draft.from ?? ""} onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value || undefined }))} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="dr-to">{t("common.to")}</Label>
            <Input id="dr-to" type="date" value={draft.to ?? ""} onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value || undefined }))} />
          </div>
        </div>
        <div className="flex justify-between gap-2">
          {allowClear ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                onChange({});
                setOpen(false);
              }}
            >
              {t("common.clearFilters")}
            </Button>
          ) : (
            <span />
          )}
          <Button
            type="button"
            size="sm"
            onClick={() => {
              onChange(draft);
              setOpen(false);
            }}
          >
            {t("common.apply")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Convert a yyyy-mm-dd range into ISO bounds for the API (end of day for `to`). */
export function rangeToQuery(r: DateRange): { from?: string; to?: string } {
  return {
    from: r.from ? new Date(`${r.from}T00:00:00`).toISOString() : undefined,
    to: r.to ? new Date(`${r.to}T23:59:59.999`).toISOString() : undefined,
  };
}
