"use client";

import Link from "next/link";
import { FolderTree, LayoutGrid, RefreshCw, Settings2, type LucideIcon } from "lucide-react";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { usePermission } from "@/hooks/use-permission";
import type { Category } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/primitives";
import { MediaImage } from "@/components/shared/media-image";

const productCount = (c: Category) => c._count?.products ?? c.productCount ?? 0;

function countAll(nodes: Category[]): number {
  return nodes.reduce((n, c) => n + productCount(c) + countAll(c.children ?? []), 0);
}

function CategoryCard({
  label,
  count,
  image,
  icon: Icon = FolderTree,
  selected,
  inactive,
  onClick,
}: {
  label: string;
  count: number;
  image?: string | null;
  icon?: LucideIcon;
  selected: boolean;
  inactive?: boolean;
  onClick: () => void;
}) {
  const { t } = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cn(
        "group flex w-44 shrink-0 snap-start items-center gap-3 rounded-card border bg-card p-3 text-start shadow-card transition-all hover:-translate-y-0.5 hover:shadow-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-52",
        selected ? "border-primary bg-primary-soft ring-1 ring-primary" : "border-border",
        inactive && "opacity-60",
      )}
    >
      <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-btn bg-accent">
        <MediaImage src={image} alt="" className="h-full w-full object-contain" fallback={<Icon className="h-6 w-6 text-primary" aria-hidden />} />
      </span>
      <span className="min-w-0">
        <span className="line-clamp-2 text-sm font-semibold leading-tight group-hover:text-primary">{label}</span>
        <span className="mt-1 block text-xs tabular text-muted-foreground">{t("products.categoryProductCount", { count })}</span>
      </span>
    </button>
  );
}

/** Category shortcuts above the products table: name, image and product count; click to filter. */
export function CategoryCards({
  categories,
  isLoading,
  isError,
  onRetry,
  selectedId,
  onSelect,
}: {
  categories: Category[] | undefined;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  selectedId?: string;
  onSelect: (id: string | undefined) => void;
}) {
  const { t, pick } = useT();
  const can = usePermission();
  const roots = categories ?? [];

  return (
    <section aria-label={t("products.browseCategories")} className="mb-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-muted-foreground">{t("products.browseCategories")}</h2>
        {can("categories:view") && (
          <Button asChild variant="ghost" size="sm">
            <Link href="/categories">
              <Settings2 /> {t("products.manageCategories")}
            </Link>
          </Button>
        )}
      </div>

      {isLoading ? (
        <div className="flex gap-3 overflow-hidden" aria-busy>
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-20 w-44 shrink-0 rounded-card sm:w-52" />
          ))}
        </div>
      ) : isError ? (
        <div role="alert" className="flex items-center gap-3 rounded-card border border-border bg-card p-3 text-sm text-muted-foreground">
          {t("common.errorTitle")}
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RefreshCw /> {t("common.retry")}
          </Button>
        </div>
      ) : roots.length === 0 ? (
        <p className="rounded-card border border-dashed border-border bg-card p-4 text-sm text-muted-foreground">{t("products.noCategories")}</p>
      ) : (
        <div className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-2 scrollbar-thin">
          <CategoryCard label={t("products.allCategories")} icon={LayoutGrid} count={countAll(roots)} selected={!selectedId} onClick={() => onSelect(undefined)} />
          {roots.map((c) => (
            <CategoryCard
              key={c.id}
              label={pick(c, "name")}
              count={productCount(c)}
              image={c.image}
              inactive={!c.isActive}
              selected={selectedId === c.id}
              onClick={() => onSelect(selectedId === c.id ? undefined : c.id)}
            />
          ))}
        </div>
      )}
    </section>
  );
}
