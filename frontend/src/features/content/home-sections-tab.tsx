"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { LayoutTemplate, Pencil, Plus, Trash2 } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { homeSectionsService } from "@/services/content.service";
import type { BannerPlacement, HomeSection, HomeSectionType } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { Badge, Card, Skeleton, Switch } from "@/components/ui/primitives";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField, FormGrid, SwitchField } from "@/components/shared/form";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { CategorySelect, ProductPicker, ReorderButtons, moveItem } from "./pickers";

const TYPES: HomeSectionType[] = [
  "BANNER_CAROUSEL",
  "CATEGORIES",
  "FEATURED_PRODUCTS",
  "BEST_SELLERS",
  "NEW_ARRIVALS",
  "PRODUCT_COLLECTION",
  "PROMO_BANNER",
  "BRANDS",
];
const PLACEMENTS: BannerPlacement[] = ["HOME_HERO", "HOME_SECONDARY", "CATEGORY_TOP"];
const USES_PLACEMENT = new Set<HomeSectionType>(["BANNER_CAROUSEL", "PROMO_BANNER"]);
const USES_LIMIT = new Set<HomeSectionType>(["CATEGORIES", "FEATURED_PRODUCTS", "BEST_SELLERS", "NEW_ARRIVALS", "BRANDS", "PRODUCT_COLLECTION"]);

interface SectionConfig {
  limit?: number;
  productIds?: string[];
  categoryId?: string;
  bannerPlacement?: BannerPlacement;
}

function useSectionSchema() {
  const { t } = useT();
  return useMemo(
    () =>
      z
        .object({
          type: z.enum(TYPES as [HomeSectionType, ...HomeSectionType[]]),
          titleEn: z.string().trim().max(120).optional(),
          titleAr: z.string().trim().max(120).optional(),
          limit: z.string().optional(),
          bannerPlacement: z.enum(["HOME_HERO", "HOME_SECONDARY", "CATEGORY_TOP"]),
          productIds: z.array(z.string()),
          categoryId: z.string().optional(),
          isActive: z.boolean(),
        })
        .superRefine((v, ctx) => {
          if (USES_LIMIT.has(v.type) && v.limit) {
            const n = Number(v.limit);
            if (!Number.isInteger(n) || n < 1 || n > 50) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["limit"], message: "1–50" });
          }
          if (v.type === "PRODUCT_COLLECTION" && v.productIds.length === 0 && !v.categoryId) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["productIds"], message: t("content.collectionHint") });
          }
        }),
    [t],
  );
}
type SectionValues = z.infer<ReturnType<typeof useSectionSchema>>;

function configOf(s?: HomeSection | null): SectionConfig {
  return (s?.config && typeof s.config === "object" ? s.config : {}) as SectionConfig;
}

function SectionDialog({
  open,
  onOpenChange,
  section,
  nextSortOrder,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  section?: HomeSection | null;
  nextSortOrder: number;
}) {
  const { t } = useT();
  const schema = useSectionSchema();
  const form = useForm<SectionValues>({ resolver: zodResolver(schema) });
  useEffect(() => {
    if (!open) return;
    const c = configOf(section);
    form.reset({
      type: section?.type ?? "FEATURED_PRODUCTS",
      titleEn: section?.titleEn ?? "",
      titleAr: section?.titleAr ?? "",
      limit: c.limit !== undefined ? String(c.limit) : "10",
      bannerPlacement: c.bannerPlacement ?? "HOME_HERO",
      productIds: Array.isArray(c.productIds) ? c.productIds : [],
      categoryId: c.categoryId ?? "",
      isActive: section?.isActive ?? true,
    });
  }, [open, section, form]);

  const save = useApiMutation(
    (v: SectionValues) => {
      const config: SectionConfig = {};
      if (USES_LIMIT.has(v.type) && v.limit) config.limit = Number(v.limit);
      if (USES_PLACEMENT.has(v.type)) config.bannerPlacement = v.bannerPlacement;
      if (v.type === "PRODUCT_COLLECTION") {
        if (v.productIds.length) config.productIds = v.productIds;
        if (v.categoryId) config.categoryId = v.categoryId;
      }
      const body = {
        type: v.type,
        titleEn: v.titleEn || null,
        titleAr: v.titleAr || null,
        config: config as Record<string, unknown>,
        isActive: v.isActive,
        ...(section ? {} : { sortOrder: nextSortOrder }),
      };
      return section ? homeSectionsService.update(section.id, body) : homeSectionsService.create(body);
    },
    { success: section ? t("common.saved") : t("common.created"), invalidate: [["home-sections"]], onSuccess: () => onOpenChange(false) },
  );
  const e = form.formState.errors;
  const type = form.watch("type");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{section ? t("content.editSection") : t("content.newSection")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <FormField label={t("content.sectionType")} htmlFor="hs-type" required>
              <NativeSelect id="hs-type" {...form.register("type")}>
                {TYPES.map((ty) => (
                  <option key={ty} value={ty}>
                    {t(`sectionType.${ty}`)}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormGrid>
              <FormField label={t("common.titleEn")} htmlFor="hs-tEn" hint={t("common.optional")}>
                <Input id="hs-tEn" {...form.register("titleEn")} />
              </FormField>
              <FormField label={t("common.titleAr")} htmlFor="hs-tAr" hint={t("common.optional")}>
                <Input id="hs-tAr" dir="rtl" {...form.register("titleAr")} />
              </FormField>
            </FormGrid>
            <fieldset className="space-y-4 rounded-btn border border-border p-4">
              <legend className="px-1 text-sm font-medium">{t("content.sectionConfig")}</legend>
              {USES_PLACEMENT.has(type) && (
                <FormField label={t("content.bannerPlacement")} htmlFor="hs-pl">
                  <NativeSelect id="hs-pl" {...form.register("bannerPlacement")}>
                    {PLACEMENTS.map((p) => (
                      <option key={p} value={p}>
                        {t(`bannerPlacement.${p}`)}
                      </option>
                    ))}
                  </NativeSelect>
                </FormField>
              )}
              {USES_LIMIT.has(type) && (
                <FormField label={t("content.limit")} htmlFor="hs-limit" error={e.limit}>
                  <Input id="hs-limit" type="number" min={1} max={50} inputMode="numeric" className="sm:w-40" {...form.register("limit")} aria-invalid={!!e.limit} />
                </FormField>
              )}
              {type === "PRODUCT_COLLECTION" && (
                <>
                  <FormField label={t("content.productIds")} error={e.productIds?.message} hint={t("content.collectionHint")}>
                    <Controller
                      control={form.control}
                      name="productIds"
                      render={({ field }) => <ProductPicker multiple value={field.value ?? []} onChange={field.onChange} invalid={!!e.productIds} />}
                    />
                  </FormField>
                  <FormField label={t("content.orCategory")} htmlFor="hs-cat">
                    <Controller
                      control={form.control}
                      name="categoryId"
                      render={({ field }) => <CategorySelect id="hs-cat" value={field.value} onChange={field.onChange} placeholder={t("common.none")} />}
                    />
                  </FormField>
                </>
              )}
              {!USES_PLACEMENT.has(type) && !USES_LIMIT.has(type) && <p className="text-sm text-muted-foreground">—</p>}
            </fieldset>
            <SwitchField control={form.control} name="isActive" label={t("common.active")} />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" loading={save.isPending}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function HomeSectionsTab() {
  const { t, pick } = useT();
  const can = usePermission();
  const query = useQuery({ queryKey: ["home-sections"], queryFn: homeSectionsService.list });
  const [dialog, setDialog] = useState<{ open: boolean; section?: HomeSection | null }>({ open: false });
  const confirm = useConfirm();
  const remove = useApiMutation((id: string) => homeSectionsService.remove(id), { success: t("common.deleted"), invalidate: [["home-sections"]] });
  const reorder = useApiMutation((ids: string[]) => homeSectionsService.reorder(ids), { invalidate: [["home-sections"]] });
  const toggle = useApiMutation((s: HomeSection) => homeSectionsService.update(s.id, { isActive: !s.isActive }), {
    success: t("common.saved"),
    invalidate: [["home-sections"]],
  });

  const rows = useMemo(() => [...(query.data?.data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder), [query.data]);
  const nextSortOrder = rows.length ? Math.max(...rows.map((r) => r.sortOrder)) + 1 : 0;

  const summary = (s: HomeSection) => {
    const c = configOf(s);
    const parts: string[] = [];
    if (c.bannerPlacement) parts.push(t(`bannerPlacement.${c.bannerPlacement}`));
    if (c.productIds?.length) parts.push(t("content.showsProducts", { count: c.productIds.length }));
    else if (c.limit) parts.push(t("content.showsItems", { count: c.limit }));
    return parts.join(" · ");
  };

  return (
    <div className="space-y-4">
      {can("content:create") && (
        <div className="flex justify-end">
          <Button onClick={() => setDialog({ open: true, section: null })}>
            <Plus /> {t("content.newSection")}
          </Button>
        </div>
      )}
      {query.isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-16 rounded-card" />
          ))}
        </div>
      ) : query.isError ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState icon={LayoutTemplate} title={t("content.noSections")} />
        </Card>
      ) : (
        <ol className="space-y-2.5">
          {rows.map((s, i) => (
            <li key={s.id}>
              <Card className="flex flex-wrap items-center gap-3 p-3 sm:flex-nowrap sm:p-4">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-sm font-semibold text-primary tabular">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{pick(s, "title") || t(`sectionType.${s.type}`)}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <Badge variant="default">{t(`sectionType.${s.type}`)}</Badge>
                    {summary(s) && <span>{summary(s)}</span>}
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <Switch
                    checked={s.isActive}
                    onCheckedChange={() => toggle.mutate(s)}
                    disabled={!can("content:update") || toggle.isPending}
                    aria-label={t("common.active")}
                  />
                  {can("content:update") && (
                    <ReorderButtons
                      first={i === 0}
                      last={i === rows.length - 1}
                      disabled={reorder.isPending}
                      onUp={() => reorder.mutate(moveItem(rows, i, -1).map((x) => x.id))}
                      onDown={() => reorder.mutate(moveItem(rows, i, 1).map((x) => x.id))}
                    />
                  )}
                  {can("content:update") && (
                    <Button variant="ghost" size="icon-sm" onClick={() => setDialog({ open: true, section: s })} aria-label={t("common.edit")}>
                      <Pencil />
                    </Button>
                  )}
                  {can("content:delete") && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="text-destructive"
                      aria-label={t("common.delete")}
                      onClick={() => confirm.ask({ action: () => remove.mutateAsync(s.id), confirmLabel: t("common.delete") })}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ol>
      )}
      <SectionDialog open={dialog.open} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} section={dialog.section} nextSortOrder={nextSortOrder} />
      {confirm.dialog}
    </div>
  );
}
