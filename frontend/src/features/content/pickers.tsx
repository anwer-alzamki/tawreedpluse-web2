"use client";

import { useMemo, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Check, Loader2, Package, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { useDebounce } from "@/hooks/use-debounce";
import { brandsService, categoriesService, productsService } from "@/services/catalog.service";
import type { Category, Product } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { Badge } from "@/components/ui/primitives";
import { MediaImage } from "@/components/shared/media-image";

/** Flattens the category tree into indented options. */
function flatten(nodes: Category[], depth = 0): { id: string; label: Category; depth: number }[] {
  return nodes.flatMap((n) => [{ id: n.id, label: n, depth }, ...flatten(n.children ?? [], depth + 1)]);
}

export function CategorySelect({
  id,
  value,
  onChange,
  placeholder,
  invalid,
  disabled,
}: {
  id?: string;
  value?: string | null;
  onChange: (v: string) => void;
  placeholder?: string;
  invalid?: boolean;
  disabled?: boolean;
}) {
  const { t, pick } = useT();
  const q = useQuery({ queryKey: ["categories", "tree"], queryFn: () => categoriesService.tree() });
  const options = useMemo(() => flatten(q.data ?? []), [q.data]);
  return (
    <NativeSelect id={id} value={value ?? ""} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid} disabled={disabled || q.isLoading}>
      <option value="">{q.isLoading ? t("common.loading") : placeholder ?? t("content.selectCategory")}</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {"— ".repeat(o.depth)}
          {pick(o.label, "name")}
        </option>
      ))}
    </NativeSelect>
  );
}

export function BrandSelect({
  id,
  value,
  onChange,
  invalid,
  disabled,
}: {
  id?: string;
  value?: string | null;
  onChange: (v: string) => void;
  invalid?: boolean;
  disabled?: boolean;
}) {
  const { t } = useT();
  const q = useQuery({ queryKey: ["brands", "options"], queryFn: () => brandsService.list({ limit: 100, sortBy: "name", sortOrder: "asc" }) });
  return (
    <NativeSelect id={id} value={value ?? ""} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid} disabled={disabled || q.isLoading}>
      <option value="">{q.isLoading ? t("common.loading") : t("content.selectBrand")}</option>
      {q.data?.data.map((b) => (
        <option key={b.id} value={b.id}>
          {b.name}
        </option>
      ))}
    </NativeSelect>
  );
}

/** Searchable product picker. `multiple` keeps an ordered list of ids; otherwise a single id. */
export function ProductPicker({
  value,
  onChange,
  multiple = false,
  invalid,
  disabled,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  multiple?: boolean;
  invalid?: boolean;
  disabled?: boolean;
}) {
  const { t, pick } = useT();
  const [term, setTerm] = useState("");
  const search = useDebounce(term);
  const results = useQuery({
    queryKey: ["products", "picker", search],
    queryFn: () => productsService.list({ search: search || undefined, limit: 20 }),
    enabled: !disabled,
  });
  // Names of already-selected products that aren't in the current result page.
  const known = new Map<string, Product>((results.data?.data ?? []).map((p) => [p.id, p]));
  const missing = value.filter((id) => !known.has(id));
  const details = useQueries({
    queries: missing.map((id) => ({ queryKey: ["products", id], queryFn: () => productsService.get(id), staleTime: 5 * 60_000 })),
  });
  details.forEach((d) => d.data && known.set(d.data.id, d.data));

  const toggle = (id: string) => {
    if (!multiple) return onChange(value[0] === id ? [] : [id]);
    onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
  };

  return (
    <div className={cn("space-y-2 rounded-btn border border-border p-2", invalid && "border-destructive")}>
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((id) => {
            const p = known.get(id);
            return (
              <Badge key={id} variant="default" className="max-w-full gap-1 py-1 pe-1">
                <span className="truncate">{p ? pick(p, "name") : `${id.slice(0, 8)}…`}</span>
                {!disabled && (
                  <button
                    type="button"
                    onClick={() => toggle(id)}
                    className="rounded-full p-0.5 hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={t("common.remove")}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </Badge>
            );
          })}
        </div>
      )}
      {!disabled && (
        <>
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder={t("content.searchProducts")}
              aria-label={t("content.searchProducts")}
              className="ps-9"
            />
          </div>
          <ul className="max-h-56 overflow-y-auto scrollbar-thin" role="listbox" aria-multiselectable={multiple}>
            {results.isLoading && (
              <li className="flex items-center justify-center gap-2 py-4 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin text-primary" /> {t("common.loading")}
              </li>
            )}
            {results.data?.data.length === 0 && <li className="py-4 text-center text-sm text-muted-foreground">{t("common.noResults")}</li>}
            {results.data?.data.map((p) => {
              const selected = value.includes(p.id);
              return (
                <li key={p.id} role="option" aria-selected={selected}>
                  <button
                    type="button"
                    onClick={() => toggle(p.id)}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-start text-sm transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none",
                      selected && "bg-accent",
                    )}
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted">
                      <MediaImage
                        src={p.image ?? p.primaryImage}
                        alt=""
                        className="h-full w-full object-cover"
                        fallback={<Package className="h-3.5 w-3.5 text-primary" aria-hidden />}
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{pick(p, "name")}</span>
                      <span className="block truncate text-xs text-muted-foreground" dir="ltr">
                        {p.sku}
                      </span>
                    </span>
                    {selected && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden />}
                  </button>
                </li>
              );
            })}
          </ul>
          {multiple && value.length > 0 && <p className="px-1 text-xs text-muted-foreground">{t("content.selectedCount", { count: value.length })}</p>}
        </>
      )}
    </div>
  );
}

/** Returns a copy of `list` with the item at `from` moved by `delta` positions. */
export function moveItem<T>(list: T[], from: number, delta: number): T[] {
  const to = from + delta;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** Up / down buttons for manual ordering (keyboard friendly; arrows flip with RTL automatically since they are vertical). */
export function ReorderButtons({
  onUp,
  onDown,
  first,
  last,
  disabled,
}: {
  onUp: () => void;
  onDown: () => void;
  first: boolean;
  last: boolean;
  disabled?: boolean;
}) {
  const { t } = useT();
  return (
    <div className="flex items-center gap-0.5">
      <Button type="button" variant="ghost" size="icon-sm" onClick={onUp} disabled={disabled || first} aria-label={t("common.moveUp")}>
        <ArrowUp />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" onClick={onDown} disabled={disabled || last} aria-label={t("common.moveDown")}>
        <ArrowDown />
      </Button>
    </div>
  );
}
