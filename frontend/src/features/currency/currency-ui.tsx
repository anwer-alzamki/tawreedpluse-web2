"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Info } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { BASE_CURRENCY, formatRate, type ProductCurrency } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { currencyService } from "@/services/currency.service";
import type { Product } from "@/types/models";
import { Badge } from "@/components/ui/primitives";
import { MoneyText } from "@/components/shared/money";

export const CURRENCY_QUERY_KEY = ["currency"] as const;

/** Current SAR→YER rate (GET /admin/currency, products:view). `rate` is null when none is set yet. */
export function useExchangeRate(enabled = true) {
  const query = useQuery({ queryKey: CURRENCY_QUERY_KEY, queryFn: currencyService.overview, enabled, staleTime: 30_000 });
  const sar = query.data?.rates.find((r) => r.currency === "SAR");
  return { ...query, rate: sar?.rate ?? null, updatedAt: sar?.updatedAt ?? null, updatedBy: sar?.updatedBy ?? null };
}

export function CurrencyBadge({ currency, className }: { currency: ProductCurrency | string; className?: string }) {
  return (
    <Badge variant={currency === BASE_CURRENCY ? "muted" : "info"} className={cn("font-mono", className)}>
      {currency}
    </Badge>
  );
}

/** "1 SAR = 140 YER · Updated 9 Nov 2026 by Admin". */
export function RateLine({ rate, updatedAt, updatedBy, className }: { rate: string; updatedAt?: string | null; updatedBy?: { fullName: string } | null; className?: string }) {
  const { t } = useT();
  const f = useFormat();
  return (
    <span className={className}>
      <span dir="ltr" className="font-medium tabular" style={{ unicodeBidi: "isolate" }}>
        {t("currency.rateLine", { rate: formatRate(rate) })}
      </span>
      {updatedAt && (
        <span className="text-muted-foreground">
          {" · "}
          {updatedBy ? t("currency.lastUpdated", { date: f.dateTime(updatedAt), name: updatedBy.fullName }) : t("currency.lastUpdatedNoUser", { date: f.dateTime(updatedAt) })}
        </span>
      )}
    </span>
  );
}

export function Callout({ tone = "warning", title, children, className }: { tone?: "warning" | "info"; title?: string; children: React.ReactNode; className?: string }) {
  const Icon = tone === "warning" ? AlertTriangle : Info;
  return (
    <div
      role={tone === "warning" ? "alert" : "note"}
      className={cn(
        "flex gap-3 rounded-btn border px-3.5 py-3 text-sm",
        tone === "warning" ? "border-warning/40 bg-warning-soft" : "border-border bg-muted/60",
        className,
      )}
    >
      <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", tone === "warning" ? "text-[rgb(var(--warning))]" : "text-muted-foreground")} aria-hidden />
      <div className="space-y-1">
        {title && <p className="font-semibold">{title}</p>}
        <div className="text-muted-foreground">{children}</div>
      </div>
    </div>
  );
}

/**
 * Admin price cell: the YER customer price first (what the app charges), and for SAR products the
 * price as entered underneath, so the two are never confused.
 */
export function ProductPriceCell({ product }: { product: Product }) {
  const { t } = useT();
  const sar = product.currency !== BASE_CURRENCY;
  if (product.priced === false || !product.sellingPriceYER) {
    return (
      <div className="space-y-1 text-sm">
        <Badge variant="warning" title={t("currency.unpricedHint")}>
          {t("currency.unpriced")}
        </Badge>
        <p className="text-xs text-muted-foreground">
          <MoneyText value={product.discountPrice ?? product.sellingPrice} currency={product.currency} />
        </p>
      </div>
    );
  }
  return (
    <div className="text-sm">
      {product.discountPriceYER ? (
        <>
          <MoneyText value={product.discountPriceYER} className="font-medium" />
          <MoneyText value={product.sellingPriceYER} className="block text-xs text-muted-foreground line-through" />
        </>
      ) : (
        <MoneyText value={product.sellingPriceYER} className="font-medium" />
      )}
      {sar && (
        <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
          <CurrencyBadge currency={product.currency} className="px-1.5 py-0 text-[10px]" />
          <MoneyText value={product.discountPrice ?? product.sellingPrice} currency={product.currency} />
        </p>
      )}
    </div>
  );
}
