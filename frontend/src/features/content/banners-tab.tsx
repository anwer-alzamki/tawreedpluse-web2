"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { CalendarClock, ImageIcon, Link2, Pencil, Plus, Trash2 } from "lucide-react";
import { useT } from "@/lib/i18n";
import { fromDateInput, toDateTimeInput, useFormat } from "@/lib/format";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { bannersService } from "@/services/content.service";
import type { Banner, BannerActionType, BannerPlacement } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { Badge, Card, Skeleton } from "@/components/ui/primitives";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField, FormGrid, SwitchField } from "@/components/shared/form";
import { ImageUploader } from "@/components/shared/image-uploader";
import { MediaImage } from "@/components/shared/media-image";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { BrandSelect, CategorySelect, ProductPicker, ReorderButtons, moveItem } from "./pickers";

const PLACEMENTS: BannerPlacement[] = ["HOME_HERO", "HOME_SECONDARY", "CATEGORY_TOP"];
const ACTIONS: BannerActionType[] = ["NONE", "CATEGORY", "PRODUCT", "BRAND", "URL"];

export function bannerState(b: Pick<Banner, "isActive" | "startsAt" | "endsAt">): "ACTIVE" | "INACTIVE" | "SCHEDULED" | "ENDED" {
  const now = Date.now();
  if (!b.isActive) return "INACTIVE";
  if (b.endsAt && new Date(b.endsAt).getTime() < now) return "ENDED";
  if (b.startsAt && new Date(b.startsAt).getTime() > now) return "SCHEDULED";
  return "ACTIVE";
}

function useBannerSchema() {
  const { t } = useT();
  return useMemo(
    () =>
      z
        .object({
          titleEn: z.string().trim().min(1, t("common.required")).max(120),
          titleAr: z.string().trim().min(1, t("common.required")).max(120),
          subtitleEn: z.string().trim().max(200).optional(),
          subtitleAr: z.string().trim().max(200).optional(),
          imageUrl: z
            .string()
            .nullable()
            .refine((v) => !!v, t("content.imageRequired")),
          imageUrlAr: z.string().nullable().optional(),
          placement: z.enum(["HOME_HERO", "HOME_SECONDARY", "CATEGORY_TOP"]),
          actionType: z.enum(["NONE", "CATEGORY", "PRODUCT", "BRAND", "URL"]),
          actionValue: z.string().trim().max(500).optional(),
          startsAt: z.string().optional(),
          endsAt: z.string().optional(),
          isActive: z.boolean(),
        })
        .superRefine((v, ctx) => {
          if (v.actionType !== "NONE" && !v.actionValue) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["actionValue"], message: t("content.targetRequired") });
          }
          if (v.actionType === "URL" && v.actionValue && !/^https?:\/\/\S+$/i.test(v.actionValue)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["actionValue"], message: t("settings.invalidUrl") });
          }
          if (v.startsAt && v.endsAt && new Date(v.endsAt) <= new Date(v.startsAt)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["endsAt"], message: t("content.endAfterStart") });
          }
        }),
    [t],
  );
}
type BannerValues = z.infer<ReturnType<typeof useBannerSchema>>;

function BannerDialog({
  open,
  onOpenChange,
  banner,
  nextSortOrder,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  banner?: Banner | null;
  nextSortOrder: (placement: BannerPlacement) => number;
}) {
  const { t } = useT();
  const schema = useBannerSchema();
  const form = useForm<BannerValues>({ resolver: zodResolver(schema) });
  useEffect(() => {
    if (open)
      form.reset({
        titleEn: banner?.titleEn ?? "",
        titleAr: banner?.titleAr ?? "",
        subtitleEn: banner?.subtitleEn ?? "",
        subtitleAr: banner?.subtitleAr ?? "",
        imageUrl: banner?.imageUrl ?? null,
        imageUrlAr: banner?.imageUrlAr ?? null,
        placement: banner?.placement ?? "HOME_HERO",
        actionType: banner?.actionType ?? "NONE",
        actionValue: banner?.actionValue ?? "",
        startsAt: toDateTimeInput(banner?.startsAt),
        endsAt: toDateTimeInput(banner?.endsAt),
        isActive: banner?.isActive ?? true,
      });
  }, [open, banner, form]);

  const save = useApiMutation(
    (v: BannerValues) => {
      const body = {
        titleEn: v.titleEn,
        titleAr: v.titleAr,
        subtitleEn: v.subtitleEn || null,
        subtitleAr: v.subtitleAr || null,
        imageUrl: v.imageUrl as string,
        imageUrlAr: v.imageUrlAr || null,
        placement: v.placement,
        actionType: v.actionType,
        actionValue: v.actionType === "NONE" ? null : v.actionValue || null,
        startsAt: fromDateInput(v.startsAt) ?? null,
        endsAt: fromDateInput(v.endsAt) ?? null,
        isActive: v.isActive,
        ...(banner && banner.placement === v.placement ? {} : { sortOrder: nextSortOrder(v.placement) }),
      };
      return banner ? bannersService.update(banner.id, body) : bannersService.create(body);
    },
    { success: banner ? t("common.saved") : t("common.created"), invalidate: [["banners"]], onSuccess: () => onOpenChange(false) },
  );
  const e = form.formState.errors;
  const actionType = form.watch("actionType");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>{banner ? t("content.editBanner") : t("content.newBanner")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <FormGrid>
              <FormField label={t("content.image")} error={e.imageUrl} required>
                <Controller
                  control={form.control}
                  name="imageUrl"
                  render={({ field }) => <ImageUploader value={field.value} onChange={field.onChange} folder="banners" aspect="aspect-[2/1]" label={t("content.image")} />}
                />
              </FormField>
              <FormField label={t("content.imageAr")} hint={t("common.optional")}>
                <Controller
                  control={form.control}
                  name="imageUrlAr"
                  render={({ field }) => <ImageUploader value={field.value} onChange={field.onChange} folder="banners" aspect="aspect-[2/1]" label={t("content.imageAr")} />}
                />
              </FormField>
            </FormGrid>
            <FormGrid>
              <FormField label={t("common.titleEn")} htmlFor="bn-tEn" error={e.titleEn} required>
                <Input id="bn-tEn" {...form.register("titleEn")} aria-invalid={!!e.titleEn} />
              </FormField>
              <FormField label={t("common.titleAr")} htmlFor="bn-tAr" error={e.titleAr} required>
                <Input id="bn-tAr" dir="rtl" {...form.register("titleAr")} aria-invalid={!!e.titleAr} />
              </FormField>
              <FormField label={t("content.subtitleEn")} htmlFor="bn-sEn" error={e.subtitleEn}>
                <Input id="bn-sEn" {...form.register("subtitleEn")} />
              </FormField>
              <FormField label={t("content.subtitleAr")} htmlFor="bn-sAr" error={e.subtitleAr}>
                <Input id="bn-sAr" dir="rtl" {...form.register("subtitleAr")} />
              </FormField>
            </FormGrid>
            <FormGrid>
              <FormField label={t("content.placement")} htmlFor="bn-pl">
                <NativeSelect id="bn-pl" {...form.register("placement")}>
                  {PLACEMENTS.map((p) => (
                    <option key={p} value={p}>
                      {t(`bannerPlacement.${p}`)}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              <FormField label={t("content.actionType")} htmlFor="bn-at">
                <NativeSelect
                  id="bn-at"
                  {...form.register("actionType", { onChange: () => form.setValue("actionValue", "") })}
                >
                  {ACTIONS.map((a) => (
                    <option key={a} value={a}>
                      {t(`bannerAction.${a}`)}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
            </FormGrid>
            {actionType !== "NONE" && (
              <FormField label={t("content.actionValue")} htmlFor="bn-av" error={e.actionValue} required>
                <Controller
                  control={form.control}
                  name="actionValue"
                  render={({ field }) =>
                    actionType === "CATEGORY" ? (
                      <CategorySelect id="bn-av" value={field.value} onChange={field.onChange} invalid={!!e.actionValue} />
                    ) : actionType === "BRAND" ? (
                      <BrandSelect id="bn-av" value={field.value} onChange={field.onChange} invalid={!!e.actionValue} />
                    ) : actionType === "PRODUCT" ? (
                      <ProductPicker value={field.value ? [field.value] : []} onChange={(ids) => field.onChange(ids[0] ?? "")} invalid={!!e.actionValue} />
                    ) : (
                      <Input
                        id="bn-av"
                        dir="ltr"
                        type="url"
                        placeholder={t("content.urlPlaceholder")}
                        value={field.value ?? ""}
                        onChange={field.onChange}
                        aria-invalid={!!e.actionValue}
                      />
                    )
                  }
                />
              </FormField>
            )}
            <div className="space-y-2">
              <p className="text-sm font-medium">{t("content.schedule")}</p>
              <FormGrid>
                <FormField label={t("content.startsAt")} htmlFor="bn-st" error={e.startsAt}>
                  <Input id="bn-st" type="datetime-local" {...form.register("startsAt")} />
                </FormField>
                <FormField label={t("content.endsAt")} htmlFor="bn-en" error={e.endsAt}>
                  <Input id="bn-en" type="datetime-local" {...form.register("endsAt")} aria-invalid={!!e.endsAt} />
                </FormField>
              </FormGrid>
              <p className="text-xs text-muted-foreground">{t("content.scheduleHint")}</p>
            </div>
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

export function BannersTab() {
  const { t, pick, locale } = useT();
  const f = useFormat();
  const can = usePermission();
  const [placement, setPlacement] = useState<BannerPlacement | "">("");
  const query = useQuery({ queryKey: ["banners", placement], queryFn: () => bannersService.list({ placement: placement || undefined, limit: 100 }) });
  const [dialog, setDialog] = useState<{ open: boolean; banner?: Banner | null }>({ open: false });
  const confirm = useConfirm();
  const remove = useApiMutation((id: string) => bannersService.remove(id), { success: t("common.deleted"), invalidate: [["banners"]] });
  const reorder = useApiMutation((ids: string[]) => bannersService.reorder(ids), { invalidate: [["banners"]] });

  const groups = useMemo(() => {
    const rows = [...(query.data?.data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
    return PLACEMENTS.map((p) => ({ placement: p, items: rows.filter((b) => b.placement === p) })).filter((g) => g.items.length > 0);
  }, [query.data]);

  const nextSortOrder = (p: BannerPlacement) => {
    const items = (query.data?.data ?? []).filter((b) => b.placement === p);
    return items.length ? Math.max(...items.map((b) => b.sortOrder)) + 1 : 0;
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <NativeSelect
          value={placement}
          onChange={(e) => setPlacement(e.target.value as BannerPlacement | "")}
          className="w-full sm:w-56"
          aria-label={t("content.placement")}
        >
          <option value="">{t("content.allPlacements")}</option>
          {PLACEMENTS.map((p) => (
            <option key={p} value={p}>
              {t(`bannerPlacement.${p}`)}
            </option>
          ))}
        </NativeSelect>
        {can("content:create") && (
          <Button onClick={() => setDialog({ open: true, banner: null })}>
            <Plus /> {t("content.newBanner")}
          </Button>
        )}
      </div>

      {query.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-64 rounded-card" />
          ))}
        </div>
      ) : query.isError ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        </Card>
      ) : groups.length === 0 ? (
        <Card>
          <EmptyState
            icon={ImageIcon}
            title={t("content.noBanners")}
            description={t("content.noBannersBody")}
            action={
              can("content:create") && (
                <Button onClick={() => setDialog({ open: true, banner: null })}>
                  <Plus /> {t("content.newBanner")}
                </Button>
              )
            }
          />
        </Card>
      ) : (
        groups.map((g) => (
          <section key={g.placement} aria-labelledby={`pl-${g.placement}`} className="space-y-3">
            <h3 id={`pl-${g.placement}`} className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {t(`bannerPlacement.${g.placement}`)} <span className="font-normal">({g.items.length})</span>
            </h3>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {g.items.map((b, i) => {
                const img = locale === "ar" && b.imageUrlAr ? b.imageUrlAr : b.imageUrl;
                return (
                  <Card key={b.id} className="flex flex-col overflow-hidden">
                    <div className="relative aspect-[2/1] bg-muted">
                      <MediaImage
                        src={img}
                        alt={pick(b, "title")}
                        className="h-full w-full object-cover"
                        fallback={
                          <div className="flex h-full w-full items-center justify-center">
                            <ImageIcon className="h-8 w-8 text-muted-foreground" aria-hidden />
                          </div>
                        }
                      />
                      <div className="absolute start-2 top-2">
                        <StatusBadge status={bannerState(b)} className="bg-card/90 backdrop-blur" />
                      </div>
                    </div>
                    <div className="flex flex-1 flex-col gap-2 p-4">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{pick(b, "title")}</p>
                        {pick(b, "subtitle") && <p className="truncate text-sm text-muted-foreground">{pick(b, "subtitle")}</p>}
                      </div>
                      <div className="flex flex-wrap gap-1.5 text-xs">
                        <Badge variant="muted">
                          <Link2 className="h-3 w-3" aria-hidden /> {t(`bannerAction.${b.actionType}`)}
                        </Badge>
                        {(b.startsAt || b.endsAt) && (
                          <Badge variant="outline">
                            <CalendarClock className="h-3 w-3" aria-hidden />
                            {b.startsAt ? f.date(b.startsAt) : "…"} – {b.endsAt ? f.date(b.endsAt) : "…"}
                          </Badge>
                        )}
                      </div>
                      <div className="mt-auto flex items-center justify-between gap-2 pt-2">
                        {can("content:update") ? (
                          <ReorderButtons
                            first={i === 0}
                            last={i === g.items.length - 1}
                            disabled={reorder.isPending}
                            onUp={() => reorder.mutate(moveItem(g.items, i, -1).map((x) => x.id))}
                            onDown={() => reorder.mutate(moveItem(g.items, i, 1).map((x) => x.id))}
                          />
                        ) : (
                          <span />
                        )}
                        <div className="flex items-center gap-1">
                          {can("content:update") && (
                            <Button variant="ghost" size="icon-sm" onClick={() => setDialog({ open: true, banner: b })} aria-label={t("common.edit")}>
                              <Pencil />
                            </Button>
                          )}
                          {can("content:delete") && (
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              className="text-destructive"
                              aria-label={t("common.delete")}
                              onClick={() => confirm.ask({ action: () => remove.mutateAsync(b.id), confirmLabel: t("common.delete") })}
                            >
                              <Trash2 />
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          </section>
        ))
      )}
      <BannerDialog open={dialog.open} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} banner={dialog.banner} nextSortOrder={nextSortOrder} />
      {confirm.dialog}
    </div>
  );
}
