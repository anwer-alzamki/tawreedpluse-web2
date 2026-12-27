"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { ColumnDef } from "@tanstack/react-table";
import { MoreHorizontal, Pencil, Plus, Tag, Trash2 } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { slugify } from "@/lib/utils";
import { useListParams } from "@/hooks/use-list-params";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { brandsService } from "@/services/catalog.service";
import { brandSchema, type BrandValues } from "@/schemas/catalog.schema";
import type { Brand } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/primitives";
import { MediaImage } from "@/components/shared/media-image";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/menus";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, FilterSelect } from "@/components/shared/data-table";
import { ActiveBadge } from "@/components/shared/status-badge";
import { FormField, FormGrid, SwitchField } from "@/components/shared/form";
import { ImageUploader } from "@/components/shared/image-uploader";
import { useConfirm } from "@/components/shared/confirm-dialog";

function BrandDialog({ open, onOpenChange, brand }: { open: boolean; onOpenChange: (o: boolean) => void; brand?: Brand | null }) {
  const { t } = useT();
  const form = useForm<BrandValues>({ resolver: zodResolver(brandSchema) });
  useEffect(() => {
    if (open)
      form.reset({
        name: brand?.name ?? "",
        slug: brand?.slug ?? "",
        logo: brand?.logo ?? null,
        descriptionEn: brand?.descriptionEn ?? "",
        descriptionAr: brand?.descriptionAr ?? "",
        countryOfOrigin: brand?.countryOfOrigin ?? "",
        website: brand?.website ?? "",
        isActive: brand?.isActive ?? true,
      });
  }, [open, brand, form]);

  const save = useApiMutation(
    (v: BrandValues) => {
      const body = {
        name: v.name,
        slug: v.slug || slugify(v.name) || undefined,
        logo: v.logo || undefined,
        descriptionEn: v.descriptionEn || undefined,
        descriptionAr: v.descriptionAr || undefined,
        countryOfOrigin: v.countryOfOrigin || undefined,
        website: v.website || undefined,
        isActive: v.isActive,
      };
      return brand ? brandsService.update(brand.id, body) : brandsService.create(body);
    },
    { success: brand ? t("common.saved") : t("common.created"), invalidate: [["brands"]], onSuccess: () => onOpenChange(false) },
  );
  const e = form.formState.errors;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{brand ? t("brands.edit") : t("brands.new")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <div className="grid gap-5 sm:grid-cols-[150px_1fr]">
              <Controller
                control={form.control}
                name="logo"
                render={({ field }) => <ImageUploader value={field.value} onChange={field.onChange} folder="brands" label={t("brands.logo")} />}
              />
              <div className="space-y-4">
                <FormField label={t("common.name")} htmlFor="b-name" error={e.name} required>
                  <Input id="b-name" {...form.register("name")} aria-invalid={!!e.name} />
                </FormField>
                <FormGrid>
                  <FormField label={t("brands.countryOfOrigin")} htmlFor="b-country">
                    <Input id="b-country" {...form.register("countryOfOrigin")} />
                  </FormField>
                  <FormField label="Slug" htmlFor="b-slug" error={e.slug} hint={t("common.optional")}>
                    <Input id="b-slug" dir="ltr" {...form.register("slug")} />
                  </FormField>
                </FormGrid>
              </div>
            </div>
            <FormField label={t("brands.website")} htmlFor="b-web" error={e.website}>
              <Input id="b-web" dir="ltr" type="url" placeholder="https://" {...form.register("website")} />
            </FormField>
            <FormGrid>
              <FormField label={t("common.descriptionEn")} htmlFor="b-dEn">
                <Textarea id="b-dEn" rows={3} {...form.register("descriptionEn")} />
              </FormField>
              <FormField label={t("common.descriptionAr")} htmlFor="b-dAr">
                <Textarea id="b-dAr" dir="rtl" rows={3} {...form.register("descriptionAr")} />
              </FormField>
            </FormGrid>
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

export function BrandsView() {
  const { t } = useT();
  const f = useFormat();
  const can = usePermission();
  const list = useListParams();
  const query = useQuery({ queryKey: ["brands", list.query], queryFn: () => brandsService.list(list.query), placeholderData: keepPreviousData });
  const [dialog, setDialog] = useState<{ open: boolean; brand?: Brand | null }>({ open: false });
  const confirm = useConfirm();
  const remove = useApiMutation((id: string) => brandsService.remove(id), { success: t("common.deleted"), invalidate: [["brands"]] });

  const columns = useMemo<ColumnDef<Brand, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: t("common.name"),
        cell: ({ row }) => (
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-btn border border-border bg-card">
              <MediaImage src={row.original.logo} alt="" className="h-full w-full object-contain" fallback={<Tag className="h-4 w-4 text-primary" />} />
            </div>
            <div>
              <p className="font-medium">{row.original.name}</p>
              <p className="text-xs text-muted-foreground" dir="ltr">
                /{row.original.slug}
              </p>
            </div>
          </div>
        ),
      },
      { accessorKey: "countryOfOrigin", header: t("brands.countryOfOrigin"), cell: ({ getValue }) => (getValue() as string) || "—" },
      {
        id: "products",
        header: t("brands.products"),
        enableSorting: false,
        cell: ({ row }) => <Badge variant="muted">{row.original._count?.products ?? row.original.productCount ?? 0}</Badge>,
      },
      { accessorKey: "isActive", header: t("common.status"), enableSorting: false, cell: ({ row }) => <ActiveBadge active={row.original.isActive} /> },
      { accessorKey: "createdAt", header: t("common.createdAt"), cell: ({ row }) => f.date(row.original.createdAt) },
      {
        id: "actions",
        header: "",
        enableHiding: false,
        cell: ({ row }) =>
          (can("brands:update") || can("brands:delete")) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={t("common.actions")}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {can("brands:update") && (
                  <DropdownMenuItem onSelect={() => setDialog({ open: true, brand: row.original })}>
                    <Pencil /> {t("common.edit")}
                  </DropdownMenuItem>
                )}
                {can("brands:delete") && (
                  <DropdownMenuItem destructive onSelect={() => confirm.ask({ action: () => remove.mutateAsync(row.original.id), confirmLabel: t("common.delete") })}>
                    <Trash2 /> {t("common.delete")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          ),
      },
    ],
    [t, f, can, confirm, remove],
  );

  return (
    <>
      <PageHeader
        title={t("brands.title")}
        description={t("brands.subtitle")}
        actions={
          can("brands:create") && (
            <Button onClick={() => setDialog({ open: true, brand: null })}>
              <Plus /> {t("brands.new")}
            </Button>
          )
        }
      />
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
      <BrandDialog open={dialog.open} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} brand={dialog.brand} />
      {confirm.dialog}
    </>
  );
}
