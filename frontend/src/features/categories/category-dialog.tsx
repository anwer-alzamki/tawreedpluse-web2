"use client";

import { useEffect } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useT } from "@/lib/i18n";
import { slugify } from "@/lib/utils";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { categoriesService, type CategoryInput } from "@/services/catalog.service";
import { categorySchema, type CategoryValues } from "@/schemas/catalog.schema";
import type { Category } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField, FormGrid, SwitchField } from "@/components/shared/form";
import { ImageUploader } from "@/components/shared/image-uploader";

function flatten(nodes: Category[], depth = 0, out: Array<{ id: string; label: string; depth: number }> = [], pick: (c: Category) => string) {
  for (const n of nodes) {
    out.push({ id: n.id, label: pick(n), depth });
    if (n.children?.length) flatten(n.children, depth + 1, out, pick);
  }
  return out;
}

function descendantIds(node: Category | undefined): Set<string> {
  const ids = new Set<string>();
  const walk = (c: Category) => {
    ids.add(c.id);
    c.children?.forEach(walk);
  };
  if (node) walk(node);
  return ids;
}

export function CategoryDialog({
  open,
  onOpenChange,
  category,
  defaultParentId,
  tree,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  category?: Category | null;
  defaultParentId?: string | null;
  tree: Category[];
}) {
  const { t, pick } = useT();
  const form = useForm<CategoryValues>({ resolver: zodResolver(categorySchema) });

  useEffect(() => {
    if (!open) return;
    form.reset({
      nameEn: category?.nameEn ?? "",
      nameAr: category?.nameAr ?? "",
      slug: category?.slug ?? "",
      descriptionEn: category?.descriptionEn ?? "",
      descriptionAr: category?.descriptionAr ?? "",
      image: category?.image ?? null,
      icon: category?.icon ?? "",
      parentId: category ? category.parentId ?? "" : defaultParentId ?? "",
      sortOrder: category?.sortOrder ?? 0,
      isActive: category?.isActive ?? true,
    });
  }, [open, category, defaultParentId, form]);

  const save = useApiMutation(
    (v: CategoryValues) => {
      const body: CategoryInput = {
        nameEn: v.nameEn,
        nameAr: v.nameAr,
        slug: v.slug || slugify(v.nameEn) || undefined,
        descriptionEn: v.descriptionEn || undefined,
        descriptionAr: v.descriptionAr || undefined,
        image: v.image || undefined,
        icon: v.icon || undefined,
        parentId: v.parentId || null,
        sortOrder: v.sortOrder,
        isActive: v.isActive,
      };
      return category ? categoriesService.update(category.id, body) : categoriesService.create(body);
    },
    { success: category ? t("common.saved") : t("common.created"), invalidate: [["categories"]], onSuccess: () => onOpenChange(false) },
  );

  // Exclude the category itself and its descendants from the parent options (no cycles).
  const findNode = (nodes: Category[], id: string): Category | undefined => {
    for (const n of nodes) {
      if (n.id === id) return n;
      const f = n.children ? findNode(n.children, id) : undefined;
      if (f) return f;
    }
    return undefined;
  };
  const blocked = category ? descendantIds(findNode(tree, category.id)) : new Set<string>();
  const parents = flatten(tree, 0, [], (c) => pick(c, "name")).filter((p) => !blocked.has(p.id));
  const errors = form.formState.errors;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{category ? t("categories.edit") : t("categories.new")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <div className="grid gap-5 sm:grid-cols-[160px_1fr]">
              <Controller
                control={form.control}
                name="image"
                render={({ field }) => <ImageUploader value={field.value} onChange={field.onChange} folder="categories" label={t("common.image")} />}
              />
              <div className="space-y-4">
                <FormGrid>
                  <FormField label={t("common.nameEn")} htmlFor="c-nameEn" error={errors.nameEn} required>
                    <Input id="c-nameEn" {...form.register("nameEn")} aria-invalid={!!errors.nameEn} />
                  </FormField>
                  <FormField label={t("common.nameAr")} htmlFor="c-nameAr" error={errors.nameAr} required>
                    <Input id="c-nameAr" dir="rtl" {...form.register("nameAr")} aria-invalid={!!errors.nameAr} />
                  </FormField>
                </FormGrid>
                <FormGrid>
                  <FormField label={t("categories.parent")} htmlFor="c-parent">
                    <NativeSelect id="c-parent" {...form.register("parentId")}>
                      <option value="">{t("categories.noParent")}</option>
                      {parents.map((p) => (
                        <option key={p.id} value={p.id}>
                          {"— ".repeat(p.depth)}
                          {p.label}
                        </option>
                      ))}
                    </NativeSelect>
                  </FormField>
                  <FormField label={t("categories.slug")} htmlFor="c-slug" error={errors.slug} hint={t("common.optional")}>
                    <Input id="c-slug" dir="ltr" placeholder="skincare" {...form.register("slug")} />
                  </FormField>
                </FormGrid>
              </div>
            </div>
            <FormGrid>
              <FormField label={t("common.descriptionEn")} htmlFor="c-dEn">
                <Textarea id="c-dEn" rows={3} {...form.register("descriptionEn")} />
              </FormField>
              <FormField label={t("common.descriptionAr")} htmlFor="c-dAr">
                <Textarea id="c-dAr" rows={3} dir="rtl" {...form.register("descriptionAr")} />
              </FormField>
            </FormGrid>
            <FormGrid cols={3}>
              <FormField label={t("categories.icon")} htmlFor="c-icon" hint={t("categories.iconHint")}>
                <Input id="c-icon" dir="ltr" {...form.register("icon")} />
              </FormField>
              <FormField label={t("common.sortOrder")} htmlFor="c-sort" error={errors.sortOrder}>
                <Input id="c-sort" type="number" min={0} {...form.register("sortOrder")} />
              </FormField>
              <div className="flex items-end">
                <div className="w-full">
                  <SwitchField control={form.control} name="isActive" label={t("common.active")} />
                </div>
              </div>
            </FormGrid>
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
