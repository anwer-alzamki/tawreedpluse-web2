"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Package, Plus, Search } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useDebounce } from "@/hooks/use-debounce";
import { productsService } from "@/services/catalog.service";
import type { Product } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/menus";
import { MediaImage } from "@/components/shared/media-image";
import { MoneyText } from "@/components/shared/money";

/** Searchable product picker (name / SKU / barcode) for purchase order lines. */
export function ProductPicker({ onPick, disabled }: { onPick: (p: Product) => void; disabled?: boolean }) {
  const { t, pick } = useT();
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const search = useDebounce(term, 300);
  const query = useQuery({
    queryKey: ["products", "picker", search],
    queryFn: () => productsService.list({ search: search || undefined, limit: 12, sortBy: "nameEn", sortOrder: "asc" }),
    enabled: open,
  });
  const rows = query.data?.data ?? [];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" disabled={disabled}>
          <Plus /> {t("purchases.addItem")}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(420px,calc(100vw-2rem))] p-0">
        <div className="relative border-b border-border p-3">
          <Search className="pointer-events-none absolute start-6 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            autoFocus
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder={t("purchases.searchProduct")}
            className="ps-9"
            aria-label={t("purchases.searchProduct")}
          />
        </div>
        <div className="max-h-80 overflow-y-auto p-1 scrollbar-thin" role="listbox">
          {query.isLoading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin text-primary" /> {t("common.loading")}
            </div>
          ) : rows.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t("common.noResults")}</p>
          ) : (
            rows.map((p) => (
              <button
                key={p.id}
                type="button"
                role="option"
                aria-selected={false}
                className="flex w-full items-center gap-3 rounded-btn px-2.5 py-2 text-start hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                onClick={() => {
                  onPick(p);
                  setOpen(false);
                  setTerm("");
                }}
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-btn border border-border bg-card">
                  <MediaImage src={p.image} alt="" className="h-full w-full object-cover" fallback={<Package className="h-4 w-4 text-primary" />} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{pick(p, "name")}</p>
                  <p className="truncate text-xs text-muted-foreground" dir="ltr">
                    {p.sku}
                    {p.variantCount ? ` · ${p.variantCount} ${t("products.variants")}` : ""}
                  </p>
                </div>
                {/* Purchase orders are in YER: show the YER cost (original SAR costs are converted). */}
                <MoneyText value={p.purchasePriceYER} className="text-xs text-muted-foreground" />
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Variant select for a line whose product has variants (loads the product's variants on demand). */
export function VariantSelect({
  productId,
  value,
  onChange,
  invalid,
  id,
}: {
  productId: string;
  value?: string;
  onChange: (variantId: string | undefined) => void;
  invalid?: boolean;
  id?: string;
}) {
  const { t, pick } = useT();
  const query = useQuery({ queryKey: ["products", "detail", productId], queryFn: () => productsService.get(productId), staleTime: 60_000 });
  return (
    <NativeSelect
      id={id}
      className="h-9 text-xs"
      value={value ?? ""}
      aria-invalid={invalid}
      aria-label={t("purchases.selectVariant")}
      disabled={query.isLoading}
      onChange={(e) => onChange(e.target.value || undefined)}
    >
      <option value="">{query.isLoading ? t("common.loading") : t("purchases.selectVariant")}</option>
      {(query.data?.variants ?? []).map((v) => (
        <option key={v.id} value={v.id}>
          {pick(v, "title")} · {v.sku}
        </option>
      ))}
    </NativeSelect>
  );
}
