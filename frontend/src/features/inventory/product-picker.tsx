"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronsUpDown, Package, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { useDebounce } from "@/hooks/use-debounce";
import { productsService } from "@/services/catalog.service";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/menus";
import { MediaImage } from "@/components/shared/media-image";
import { LoadingState } from "@/components/shared/states";

export interface PickedProduct {
  id: string;
  sku: string;
  nameEn: string;
  nameAr: string;
}

/** Searchable product combobox (name / SKU / barcode). */
export function ProductPicker({
  value,
  onChange,
  placeholder,
  id,
  className,
  allowClear,
  invalid,
}: {
  value: PickedProduct | null;
  onChange: (p: PickedProduct | null) => void;
  placeholder?: string;
  id?: string;
  className?: string;
  allowClear?: boolean;
  invalid?: boolean;
}) {
  const { t, pick } = useT();
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const search = useDebounce(term, 250);
  const query = useQuery({
    queryKey: ["products", "picker", search],
    queryFn: () => productsService.list({ search: search || undefined, limit: 12, includeArchived: true }),
    enabled: open,
  });

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className={cn("relative", className)}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-invalid={invalid}
            className={cn("w-full justify-between font-normal", invalid && "border-destructive", allowClear && value && "pe-16")}
          >
            <span className={cn("truncate", !value && "text-muted-foreground")}>
              {value ? `${pick(value, "name")} · ${value.sku}` : placeholder ?? t("inventory.selectProduct")}
            </span>
            <ChevronsUpDown className="opacity-50" />
          </Button>
        </PopoverTrigger>
        {allowClear && value && (
          <button
            type="button"
            className="absolute end-9 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={() => onChange(null)}
            aria-label={t("common.clearFilters")}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <PopoverContent align="start" className="w-[--radix-popover-trigger-width] min-w-[280px] p-2">
        <div className="relative mb-2">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input autoFocus value={term} onChange={(e) => setTerm(e.target.value)} placeholder={`${t("common.name")}, SKU, barcode…`} className="ps-9" aria-label={t("common.search")} />
        </div>
        <div className="max-h-64 overflow-y-auto scrollbar-thin" role="listbox">
          {query.isLoading ? (
            <LoadingState className="py-6" />
          ) : !query.data?.data.length ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t("common.noResults")}</p>
          ) : (
            query.data.data.map((p) => (
              <button
                key={p.id}
                type="button"
                role="option"
                aria-selected={value?.id === p.id}
                onClick={() => {
                  onChange({ id: p.id, sku: p.sku, nameEn: p.nameEn, nameAr: p.nameAr });
                  setOpen(false);
                }}
                className="flex w-full items-center gap-3 rounded-btn px-2 py-2 text-start text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-btn border border-border bg-muted">
                  <MediaImage src={p.image} alt="" className="h-full w-full object-cover" fallback={<Package className="h-4 w-4 text-muted-foreground" />} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-1 font-medium">{pick(p, "name")}</span>
                  <span className="block font-mono text-xs text-muted-foreground" dir="ltr">
                    {p.sku} · {p.stockQuantity}
                  </span>
                </span>
                {value?.id === p.id && <Check className="h-4 w-4 text-primary" />}
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
