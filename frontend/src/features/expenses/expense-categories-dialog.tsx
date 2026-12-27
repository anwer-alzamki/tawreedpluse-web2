"use client";

import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Pencil, Plus, Tags, Trash2 } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { expensesService } from "@/services/purchasing.service";
import { expenseCategorySchema, type ExpenseCategoryValues } from "@/schemas/purchasing.schema";
import type { ExpenseCategory } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/primitives";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FormField, FormGrid, SwitchField } from "@/components/shared/form";
import { ActiveBadge } from "@/components/shared/status-badge";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { useConfirm } from "@/components/shared/confirm-dialog";

function CategoryForm({ category, onDone }: { category: ExpenseCategory | null; onDone: () => void }) {
  const { t } = useT();
  const form = useForm<ExpenseCategoryValues>({
    resolver: zodResolver(expenseCategorySchema),
    defaultValues: {
      code: category?.code ?? "",
      nameEn: category?.nameEn ?? "",
      nameAr: category?.nameAr ?? "",
      excludeFromPnl: category?.excludeFromPnl ?? false,
      isActive: category?.isActive ?? true,
      sortOrder: category?.sortOrder ?? 0,
    },
  });
  const save = useApiMutation(
    (v: ExpenseCategoryValues) =>
      category ? expensesService.updateCategory(category.id, v) : expensesService.createCategory(v),
    { success: category ? t("common.saved") : t("common.created"), invalidate: [["expense-categories"], ["expenses"], ["reports"]], onSuccess: onDone },
  );
  const e = form.formState.errors;

  return (
    <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="space-y-4 rounded-card border border-border bg-muted/30 p-4" noValidate>
      <FormGrid cols={3}>
        <FormField label={t("common.code")} htmlFor="ec-code" error={e.code} hint={t("expenses.codeHint")} required>
          <Input
            id="ec-code"
            dir="ltr"
            {...form.register("code", { setValueAs: (v: string) => v.toUpperCase() })}
            aria-invalid={!!e.code}
          />
        </FormField>
        <FormField label={t("common.nameEn")} htmlFor="ec-en" error={e.nameEn} required>
          <Input id="ec-en" {...form.register("nameEn")} aria-invalid={!!e.nameEn} />
        </FormField>
        <FormField label={t("common.nameAr")} htmlFor="ec-ar" error={e.nameAr} required>
          <Input id="ec-ar" dir="rtl" {...form.register("nameAr")} aria-invalid={!!e.nameAr} />
        </FormField>
      </FormGrid>
      <FormGrid cols={3}>
        <FormField label={t("common.sortOrder")} htmlFor="ec-sort" error={e.sortOrder}>
          <Input id="ec-sort" type="number" min={0} {...form.register("sortOrder")} />
        </FormField>
        <div className="sm:col-span-2 grid gap-3 sm:grid-cols-2">
          <SwitchField control={form.control} name="excludeFromPnl" label={t("expenses.excludeFromPnl")} description={t("expenses.excludeHint")} />
          <SwitchField control={form.control} name="isActive" label={t("common.active")} />
        </div>
      </FormGrid>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" size="sm" loading={save.isPending}>
          {t("common.save")}
        </Button>
      </div>
    </form>
  );
}

export function ExpenseCategoriesDialog({
  open,
  onOpenChange,
  categories,
  isLoading,
  isError,
  error,
  onRetry,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  categories: ExpenseCategory[];
  isLoading?: boolean;
  isError?: boolean;
  error?: unknown;
  onRetry?: () => void;
}) {
  const { t, pick } = useT();
  const can = usePermission();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<ExpenseCategory | null | undefined>(undefined);
  const remove = useApiMutation((id: string) => expensesService.removeCategory(id), {
    success: t("common.deleted"),
    invalidate: [["expense-categories"]],
  });
  useEffect(() => {
    if (!open) setEditing(undefined);
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>{t("expenses.categories")}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {editing !== undefined && <CategoryForm key={editing?.id ?? "new"} category={editing} onDone={() => setEditing(undefined)} />}
          {isLoading ? (
            <LoadingState />
          ) : isError ? (
            <ErrorState error={error} onRetry={onRetry} />
          ) : categories.length === 0 ? (
            <EmptyState icon={Tags} title={t("expenses.noCategories")} />
          ) : (
            <div className="overflow-x-auto rounded-btn border border-border">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{t("common.name")}</TableHead>
                    <TableHead>{t("common.code")}</TableHead>
                    <TableHead>{t("expenses.count")}</TableHead>
                    <TableHead>{t("common.status")}</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {categories.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>
                        <p className="font-medium">{pick(c, "name")}</p>
                        {c.excludeFromPnl && (
                          <Badge variant="violet" className="mt-1">
                            {t("expenses.excluded")}
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell dir="ltr" className="font-mono text-xs">
                        {c.code}
                      </TableCell>
                      <TableCell className="tabular">{c._count?.expenses ?? 0}</TableCell>
                      <TableCell>
                        <ActiveBadge active={c.isActive} />
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1">
                          {can("expenses:update") && (
                            <Button variant="ghost" size="icon-sm" aria-label={t("common.edit")} onClick={() => setEditing(c)}>
                              <Pencil />
                            </Button>
                          )}
                          {can("expenses:delete") && (
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t("common.delete")}
                              disabled={(c._count?.expenses ?? 0) > 0}
                              onClick={() =>
                                confirm.ask({
                                  description: t("expenses.categoryDeleteConfirm"),
                                  confirmLabel: t("common.delete"),
                                  action: () => remove.mutateAsync(c.id),
                                })
                              }
                            >
                              <Trash2 className="text-destructive" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.close")}
          </Button>
          {can("expenses:create") && (
            <Button type="button" onClick={() => setEditing(null)} disabled={editing === null}>
              <Plus /> {t("expenses.newCategory")}
            </Button>
          )}
        </DialogFooter>
        {confirm.dialog}
      </DialogContent>
    </Dialog>
  );
}
