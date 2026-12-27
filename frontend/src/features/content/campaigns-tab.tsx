"use client";

import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import type { ColumnDef } from "@tanstack/react-table";
import { Megaphone, MoreHorizontal, Pencil, Plus, Send, Trash2 } from "lucide-react";
import { useT } from "@/lib/i18n";
import { fromDateInput, toDateTimeInput, useFormat } from "@/lib/format";
import { useListParams } from "@/hooks/use-list-params";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { campaignsService } from "@/services/content.service";
import { couponsService } from "@/services/sales.service";
import type { Campaign } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { MediaImage } from "@/components/shared/media-image";
import { Badge } from "@/components/ui/primitives";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menus";
import { DataTable, FilterSelect } from "@/components/shared/data-table";
import { FormField, FormGrid, SwitchField } from "@/components/shared/form";
import { ImageUploader } from "@/components/shared/image-uploader";
import { StatusBadge } from "@/components/shared/status-badge";
import { useConfirm } from "@/components/shared/confirm-dialog";

function campaignStatus(c: Campaign): NonNullable<Campaign["status"]> | "INACTIVE" {
  if (c.status) return c.status;
  const now = Date.now();
  if (!c.isActive) return "INACTIVE";
  if (new Date(c.endsAt).getTime() < now) return "ENDED";
  if (new Date(c.startsAt).getTime() > now) return "SCHEDULED";
  return "ACTIVE";
}

function useCampaignSchema() {
  const { t } = useT();
  return useMemo(
    () =>
      z
        .object({
          nameEn: z.string().trim().min(2, t("errors.tooShort")).max(150),
          nameAr: z.string().trim().min(2, t("errors.tooShort")).max(150),
          descriptionEn: z.string().trim().max(1000).optional(),
          descriptionAr: z.string().trim().max(1000).optional(),
          imageUrl: z.string().nullable().optional(),
          couponId: z.string().optional(),
          startsAt: z.string().min(1, t("common.required")),
          endsAt: z.string().min(1, t("common.required")),
          isActive: z.boolean(),
          pushTitleEn: z.string().trim().max(120).optional(),
          pushTitleAr: z.string().trim().max(120).optional(),
          pushBodyEn: z.string().trim().max(500).optional(),
          pushBodyAr: z.string().trim().max(500).optional(),
        })
        .superRefine((v, ctx) => {
          if (v.startsAt && v.endsAt && new Date(v.endsAt) <= new Date(v.startsAt)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["endsAt"], message: t("content.endAfterStart") });
          }
        }),
    [t],
  );
}
type CampaignValues = z.infer<ReturnType<typeof useCampaignSchema>>;

function CampaignDialog({ open, onOpenChange, campaign }: { open: boolean; onOpenChange: (o: boolean) => void; campaign?: Campaign | null }) {
  const { t } = useT();
  const form = useForm<CampaignValues>({ resolver: zodResolver(useCampaignSchema()) });
  const coupons = useQuery({ queryKey: ["coupons", "options"], queryFn: () => couponsService.list({ limit: 100 }), enabled: open });
  useEffect(() => {
    if (open)
      form.reset({
        nameEn: campaign?.nameEn ?? "",
        nameAr: campaign?.nameAr ?? "",
        descriptionEn: campaign?.descriptionEn ?? "",
        descriptionAr: campaign?.descriptionAr ?? "",
        imageUrl: campaign?.imageUrl ?? null,
        couponId: campaign?.couponId ?? "",
        startsAt: toDateTimeInput(campaign?.startsAt),
        endsAt: toDateTimeInput(campaign?.endsAt),
        isActive: campaign?.isActive ?? true,
        pushTitleEn: campaign?.pushTitleEn ?? "",
        pushTitleAr: campaign?.pushTitleAr ?? "",
        pushBodyEn: campaign?.pushBodyEn ?? "",
        pushBodyAr: campaign?.pushBodyAr ?? "",
      });
  }, [open, campaign, form]);

  const save = useApiMutation(
    (v: CampaignValues) => {
      const body = {
        nameEn: v.nameEn,
        nameAr: v.nameAr,
        descriptionEn: v.descriptionEn || null,
        descriptionAr: v.descriptionAr || null,
        imageUrl: v.imageUrl || null,
        couponId: v.couponId || null,
        startsAt: fromDateInput(v.startsAt) as string,
        endsAt: fromDateInput(v.endsAt) as string,
        isActive: v.isActive,
        pushTitleEn: v.pushTitleEn || null,
        pushTitleAr: v.pushTitleAr || null,
        pushBodyEn: v.pushBodyEn || null,
        pushBodyAr: v.pushBodyAr || null,
      };
      return campaign ? campaignsService.update(campaign.id, body) : campaignsService.create(body);
    },
    { success: campaign ? t("common.saved") : t("common.created"), invalidate: [["campaigns"]], onSuccess: () => onOpenChange(false) },
  );
  const e = form.formState.errors;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>{campaign ? t("content.editCampaign") : t("content.newCampaign")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <div className="grid gap-5 sm:grid-cols-[220px_1fr]">
              <Controller
                control={form.control}
                name="imageUrl"
                render={({ field }) => <ImageUploader value={field.value} onChange={field.onChange} folder="campaigns" aspect="aspect-[4/3]" label={t("common.image")} />}
              />
              <div className="space-y-4">
                <FormGrid>
                  <FormField label={t("common.nameEn")} htmlFor="cp-nEn" error={e.nameEn} required>
                    <Input id="cp-nEn" {...form.register("nameEn")} aria-invalid={!!e.nameEn} />
                  </FormField>
                  <FormField label={t("common.nameAr")} htmlFor="cp-nAr" error={e.nameAr} required>
                    <Input id="cp-nAr" dir="rtl" {...form.register("nameAr")} aria-invalid={!!e.nameAr} />
                  </FormField>
                  <FormField label={t("content.startsAt")} htmlFor="cp-st" error={e.startsAt} required>
                    <Input id="cp-st" type="datetime-local" {...form.register("startsAt")} aria-invalid={!!e.startsAt} />
                  </FormField>
                  <FormField label={t("content.endsAt")} htmlFor="cp-en" error={e.endsAt} required>
                    <Input id="cp-en" type="datetime-local" {...form.register("endsAt")} aria-invalid={!!e.endsAt} />
                  </FormField>
                </FormGrid>
                <FormField label={t("content.coupon")} htmlFor="cp-cp">
                  <NativeSelect id="cp-cp" {...form.register("couponId")} disabled={coupons.isLoading}>
                    <option value="">{coupons.isLoading ? t("common.loading") : t("content.noCoupon")}</option>
                    {coupons.data?.data.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code}
                      </option>
                    ))}
                  </NativeSelect>
                </FormField>
              </div>
            </div>
            <FormGrid>
              <FormField label={t("common.descriptionEn")} htmlFor="cp-dEn">
                <Textarea id="cp-dEn" rows={3} {...form.register("descriptionEn")} />
              </FormField>
              <FormField label={t("common.descriptionAr")} htmlFor="cp-dAr">
                <Textarea id="cp-dAr" dir="rtl" rows={3} {...form.register("descriptionAr")} />
              </FormField>
            </FormGrid>
            <fieldset className="space-y-4 rounded-btn border border-border p-4">
              <legend className="px-1 text-sm font-medium">{t("content.pushContent")}</legend>
              <p className="text-xs text-muted-foreground">{t("content.pushHint")}</p>
              <FormGrid>
                <FormField label={t("content.pushTitleEn")} htmlFor="cp-ptEn">
                  <Input id="cp-ptEn" {...form.register("pushTitleEn")} />
                </FormField>
                <FormField label={t("content.pushTitleAr")} htmlFor="cp-ptAr">
                  <Input id="cp-ptAr" dir="rtl" {...form.register("pushTitleAr")} />
                </FormField>
                <FormField label={t("content.pushBodyEn")} htmlFor="cp-pbEn">
                  <Textarea id="cp-pbEn" rows={2} {...form.register("pushBodyEn")} />
                </FormField>
                <FormField label={t("content.pushBodyAr")} htmlFor="cp-pbAr">
                  <Textarea id="cp-pbAr" dir="rtl" rows={2} {...form.register("pushBodyAr")} />
                </FormField>
              </FormGrid>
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

export function CampaignsTab() {
  const { t, pick } = useT();
  const f = useFormat();
  const can = usePermission();
  const list = useListParams();
  const query = useQuery({ queryKey: ["campaigns", list.query], queryFn: () => campaignsService.list(list.query), placeholderData: keepPreviousData });
  const [dialog, setDialog] = useState<{ open: boolean; campaign?: Campaign | null }>({ open: false });
  const confirm = useConfirm();
  const remove = useApiMutation((id: string) => campaignsService.remove(id), { success: t("common.deleted"), invalidate: [["campaigns"]] });
  const send = useApiMutation((id: string) => campaignsService.send(id), { success: t("content.pushQueued"), invalidate: [["campaigns"]] });
  // Matches the backend guard on POST /admin/campaigns/:id/send (both permissions required).
  const canPush = can(["content:update", "notifications:create"], "all");

  const columns = useMemo<ColumnDef<Campaign, unknown>[]>(
    () => [
      {
        id: "name",
        accessorKey: "nameEn",
        header: t("common.name"),
        cell: ({ row }) => (
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-14 shrink-0 items-center justify-center overflow-hidden rounded-btn border border-border bg-muted">
              <MediaImage src={row.original.imageUrl} alt="" className="h-full w-full object-cover" fallback={<Megaphone className="h-4 w-4 text-primary" aria-hidden />} />
            </div>
            <div className="min-w-0">
              <p className="truncate font-medium">{pick(row.original, "name")}</p>
              {row.original.pushSentAt && (
                <p className="text-xs text-muted-foreground">{t("content.pushSent", { date: f.dateTime(row.original.pushSentAt) })}</p>
              )}
            </div>
          </div>
        ),
      },
      { id: "status", header: t("common.status"), enableSorting: false, cell: ({ row }) => <StatusBadge status={campaignStatus(row.original)} /> },
      {
        accessorKey: "startsAt",
        header: t("common.period"),
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-sm">
            {f.date(row.original.startsAt)} – {f.date(row.original.endsAt)}
          </span>
        ),
      },
      {
        id: "coupon",
        header: t("content.coupon"),
        enableSorting: false,
        cell: ({ row }) =>
          row.original.coupon ? (
            <Badge variant="default" dir="ltr">
              {row.original.coupon.code}
            </Badge>
          ) : (
            "—"
          ),
      },
      {
        id: "actions",
        header: "",
        enableHiding: false,
        cell: ({ row }) => {
          const c = row.original;
          if (!can("content:update") && !can("content:delete") && !canPush) return null;
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={t("common.actions")}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {can("content:update") && (
                  <DropdownMenuItem onSelect={() => setDialog({ open: true, campaign: c })}>
                    <Pencil /> {t("common.edit")}
                  </DropdownMenuItem>
                )}
                {canPush && (
                  <DropdownMenuItem
                    onSelect={() => {
                      if (!c.pushTitleEn || !c.pushTitleAr || !c.pushBodyEn || !c.pushBodyAr) {
                        toast.error(t("content.pushMissing"));
                        return;
                      }
                      confirm.ask({
                        title: t("content.sendPush"),
                        description: t("content.sendPushConfirm"),
                        confirmLabel: t("common.send"),
                        destructive: false,
                        action: () => send.mutateAsync(c.id),
                      });
                    }}
                  >
                    <Send /> {t("content.sendPush")}
                  </DropdownMenuItem>
                )}
                {can("content:delete") && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem destructive onSelect={() => confirm.ask({ action: () => remove.mutateAsync(c.id), confirmLabel: t("common.delete") })}>
                      <Trash2 /> {t("common.delete")}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          );
        },
      },
    ],
    [t, f, pick, can, canPush, confirm, remove, send],
  );

  return (
    <>
      <DataTable
        columns={columns}
        data={query.data?.data}
        meta={query.data?.meta}
        isLoading={query.isLoading}
        isError={query.isError}
        error={query.error}
        onRetry={() => query.refetch()}
        page={list.page}
        onPageChange={list.setPage}
        limit={list.limit}
        onLimitChange={list.setLimit}
        sorting={list.sorting}
        onSortingChange={list.setSorting}
        search={list.search}
        onSearchChange={list.setSearch}
        activeFilterCount={list.activeFilterCount}
        onResetFilters={list.resetFilters}
        emptyTitle={t("content.noCampaigns")}
        toolbarActions={
          can("content:create") && (
            <Button onClick={() => setDialog({ open: true, campaign: null })}>
              <Plus /> {t("content.newCampaign")}
            </Button>
          )
        }
        filters={
          <FilterSelect
            label={t("common.status")}
            value={list.filters.isActive}
            onChange={(v) => list.setFilter("isActive", v)}
            options={[
              { value: "true", label: t("common.active") },
              { value: "false", label: t("common.inactive") },
            ]}
          />
        }
      />
      <CampaignDialog open={dialog.open} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} campaign={dialog.campaign} />
      {confirm.dialog}
    </>
  );
}
