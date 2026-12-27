"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, FolderTree, MoreHorizontal, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { categoriesService } from "@/services/catalog.service";
import type { Category } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge, Card } from "@/components/ui/primitives";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/menus";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { ActiveBadge } from "@/components/shared/status-badge";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { MediaImage } from "@/components/shared/media-image";
import { CategoryDialog } from "./category-dialog";

function filterTree(nodes: Category[], term: string, pick: (c: Category) => string): Category[] {
  if (!term) return nodes;
  const q = term.toLowerCase();
  return nodes
    .map((n) => {
      const children = filterTree(n.children ?? [], term, pick);
      const match = pick(n).toLowerCase().includes(q) || n.slug.includes(q) || n.nameEn.toLowerCase().includes(q) || n.nameAr.includes(term);
      return match || children.length ? { ...n, children } : null;
    })
    .filter(Boolean) as Category[];
}

export function CategoriesView() {
  const { t, pick } = useT();
  const can = usePermission();
  const query = useQuery({ queryKey: ["categories", "tree"], queryFn: () => categoriesService.tree() });
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<{ open: boolean; category?: Category | null; parentId?: string | null }>({ open: false });
  const confirm = useConfirm();
  const remove = useApiMutation((id: string) => categoriesService.remove(id), { success: t("common.deleted"), invalidate: [["categories"]] });

  const tree = useMemo(() => filterTree(query.data ?? [], search.trim(), (c) => pick(c, "name")), [query.data, search, pick]);

  const toggle = (id: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const renderNode = (c: Category, depth: number): React.ReactNode => {
    const hasChildren = !!c.children?.length;
    const isCollapsed = collapsed.has(c.id) && !search;
    const productCount = c._count?.products ?? c.productCount ?? 0;
    return (
      <li key={c.id} role="treeitem" aria-expanded={hasChildren ? !isCollapsed : undefined} aria-selected={false}>
        <div
          className="group flex items-center gap-3 border-b border-border px-4 py-3 transition-colors hover:bg-accent/40"
          style={{ paddingInlineStart: `${16 + depth * 28}px` }}
        >
          <button
            type="button"
            onClick={() => hasChildren && toggle(c.id)}
            className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent", !hasChildren && "invisible")}
            aria-label={isCollapsed ? "Expand" : "Collapse"}
          >
            {isCollapsed ? <ChevronRight className="h-4 w-4 rtl-flip" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-btn bg-accent">
            <MediaImage src={c.image} alt="" className="h-full w-full object-cover" fallback={<FolderTree className="h-4 w-4 text-primary" />} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{pick(c, "name")}</p>
            <p className="truncate text-xs text-muted-foreground" dir="ltr">
              /{c.slug}
            </p>
          </div>
          <div className="hidden items-center gap-2 sm:flex">
            <Badge variant="muted" className="tabular">
              {productCount} {t("categories.products")}
            </Badge>
            {hasChildren && (
              <Badge variant="outline" className="tabular">
                {c.children!.length} {t("categories.subcategories")}
              </Badge>
            )}
            <span className="w-10 text-center text-xs tabular text-muted-foreground" title={t("common.sortOrder")}>
              #{c.sortOrder}
            </span>
          </div>
          <ActiveBadge active={c.isActive} />
          {(can("categories:update") || can("categories:delete") || can("categories:create")) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={t("common.actions")}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {can("categories:create") && (
                  <DropdownMenuItem onSelect={() => setDialog({ open: true, category: null, parentId: c.id })}>
                    <Plus /> {t("categories.subcategories")}
                  </DropdownMenuItem>
                )}
                {can("categories:update") && (
                  <DropdownMenuItem onSelect={() => setDialog({ open: true, category: c })}>
                    <Pencil /> {t("common.edit")}
                  </DropdownMenuItem>
                )}
                {can("categories:delete") && (
                  <DropdownMenuItem
                    destructive
                    onSelect={() =>
                      confirm.ask({ description: t("categories.deleteConfirm"), confirmLabel: t("common.delete"), action: () => remove.mutateAsync(c.id) })
                    }
                  >
                    <Trash2 /> {t("common.delete")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {hasChildren && !isCollapsed && <ul role="group">{c.children!.map((ch) => renderNode(ch, depth + 1))}</ul>}
      </li>
    );
  };

  return (
    <>
      <PageHeader
        title={t("categories.title")}
        description={t("categories.subtitle")}
        actions={
          can("categories:create") && (
            <Button onClick={() => setDialog({ open: true, category: null, parentId: null })}>
              <Plus /> {t("categories.new")}
            </Button>
          )
        }
      />
      <Card className="overflow-hidden">
        <div className="border-b border-border p-4">
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("common.searchPlaceholder")} className="ps-9" aria-label={t("common.search")} />
          </div>
        </div>
        {query.isLoading ? (
          <LoadingState />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : tree.length === 0 ? (
          <EmptyState
            icon={FolderTree}
            title={search ? t("common.noResults") : undefined}
            action={
              !search &&
              can("categories:create") && (
                <Button size="sm" onClick={() => setDialog({ open: true })}>
                  <Plus /> {t("categories.new")}
                </Button>
              )
            }
          />
        ) : (
          <ul role="tree" aria-label={t("categories.title")}>
            {tree.map((c) => renderNode(c, 0))}
          </ul>
        )}
      </Card>
      <CategoryDialog
        open={dialog.open}
        onOpenChange={(open) => setDialog((d) => ({ ...d, open }))}
        category={dialog.category}
        defaultParentId={dialog.parentId}
        tree={query.data ?? []}
      />
      {confirm.dialog}
    </>
  );
}
