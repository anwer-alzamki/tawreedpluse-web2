"use client";

import { cn } from "@/lib/utils";
import { useFormat } from "@/lib/format";
import { BASE_CURRENCY } from "@/lib/currency";

export function MoneyText({
  value,
  currency = BASE_CURRENCY,
  className,
  compact,
  signed,
}: {
  value: string | number | null | undefined;
  currency?: string;
  className?: string;
  compact?: boolean;
  signed?: boolean;
}) {
  const f = useFormat();
  const n = Number(value ?? 0);
  const text = compact ? f.compactMoney(value, currency) : f.money(value, currency);
  return (
    <span
      className={cn("tabular whitespace-nowrap", signed && n < 0 && "text-destructive", className)}
      dir="ltr"
      style={{ unicodeBidi: "isolate" }}
    >
      {signed && n > 0 ? "+" : ""}
      {text}
    </span>
  );
}

export function NumberText({ value, className }: { value: number | string | null | undefined; className?: string }) {
  const f = useFormat();
  return <span className={cn("tabular", className)}>{f.number(value)}</span>;
}
