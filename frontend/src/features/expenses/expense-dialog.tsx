"use client";

import { useEffect } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ExternalLink } from "lucide-react";
import { useT } from "@/lib/i18n";
import { toDateInput } from "@/lib/format";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { expensesService, type ExpenseInput } from "@/services/purchasing.service";
import { RECEIPT_ACCEPT } from "@/services/uploads.service";
import { expenseSchema, type ExpenseValues } from "@/schemas/purchasing.schema";
import type { Expense, ExpenseCategory } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField, FormGrid } from "@/components/shared/form";
import { ImageUploader } from "@/components/shared/image-uploader";
import { SETTLEMENT_METHODS } from "@/features/suppliers/supplier-payment-dialog";

export function ExpenseDialog({
  open,
  onOpenChange,
  expense,
  categories,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  expense?: Expense | null;
  categories: ExpenseCategory[];
}) {
  const { t, pick } = useT();
  const form = useForm<ExpenseValues>({ resolver: zodResolver(expenseSchema) });

  useEffect(() => {
    if (open)
      form.reset({
        categoryId: expense?.categoryId ?? "",
        title: expense?.title ?? "",
        description: expense?.description ?? "",
        vendor: expense?.vendor ?? "",
        reference: expense?.reference ?? "",
        amount: expense ? String(expense.amount) : "",
        receiptUrl: expense?.receiptUrl ?? null,
        paymentMethod: expense?.paymentMethod ?? "BANK_TRANSFER",
        expenseDate: toDateInput(expense?.expenseDate ?? new Date()),
      });
  }, [open, expense, form]);

  const save = useApiMutation(
    (v: ExpenseValues) => {
      const body: ExpenseInput = {
        categoryId: v.categoryId,
        title: v.title.trim(),
        description: v.description?.trim() || undefined,
        vendor: v.vendor?.trim() || undefined,
        reference: v.reference?.trim() || undefined,
        amount: v.amount,
        receiptUrl: v.receiptUrl || null,
        paymentMethod: v.paymentMethod,
        expenseDate: v.expenseDate,
      };
      return expense ? expensesService.update(expense.id, body) : expensesService.create(body);
    },
    {
      success: expense ? t("common.saved") : t("common.created"),
      invalidate: [["expenses"], ["reports"]],
      onSuccess: () => onOpenChange(false),
    },
  );
  const e = form.formState.errors;
  const selected = categories.find((c) => c.id === form.watch("categoryId"));
  // show active categories, plus the current one when editing
  const options = categories.filter((c) => c.isActive || c.id === expense?.categoryId);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{expense ? t("expenses.edit") : t("expenses.new")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <div className="grid gap-5 sm:grid-cols-[1fr_180px]">
              <div className="space-y-4">
                <FormField label={t("expenses.titleField")} htmlFor="ex-title" error={e.title} required>
                  <Input id="ex-title" {...form.register("title")} aria-invalid={!!e.title} />
                </FormField>
                <FormGrid>
                  <FormField
                    label={t("expenses.category")}
                    htmlFor="ex-cat"
                    error={e.categoryId}
                    required
                    hint={selected?.excludeFromPnl ? t("expenses.excludeHint") : undefined}
                  >
                    <NativeSelect id="ex-cat" {...form.register("categoryId")} aria-invalid={!!e.categoryId}>
                      <option value="">—</option>
                      {options.map((c) => (
                        <option key={c.id} value={c.id}>
                          {pick(c, "name")}
                        </option>
                      ))}
                    </NativeSelect>
                  </FormField>
                  <FormField label={t("common.amount")} htmlFor="ex-amount" error={e.amount} required>
                    <Input id="ex-amount" dir="ltr" inputMode="decimal" placeholder="0.00" {...form.register("amount")} aria-invalid={!!e.amount} />
                  </FormField>
                  <FormField label={t("expenses.expenseDate")} htmlFor="ex-date" error={e.expenseDate} required>
                    <Input id="ex-date" type="date" {...form.register("expenseDate")} aria-invalid={!!e.expenseDate} />
                  </FormField>
                  <FormField label={t("expenses.paymentMethod")} htmlFor="ex-method" error={e.paymentMethod}>
                    <NativeSelect id="ex-method" {...form.register("paymentMethod")}>
                      {SETTLEMENT_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {t(`settlementMethod.${m}`)}
                        </option>
                      ))}
                    </NativeSelect>
                  </FormField>
                  <FormField label={t("expenses.vendor")} htmlFor="ex-vendor" error={e.vendor}>
                    <Input id="ex-vendor" {...form.register("vendor")} />
                  </FormField>
                  <FormField label={t("expenses.reference")} htmlFor="ex-ref" error={e.reference}>
                    <Input id="ex-ref" dir="ltr" {...form.register("reference")} />
                  </FormField>
                </FormGrid>
              </div>
              <div className="space-y-2">
                <p className="text-sm font-medium">{t("expenses.receipt")}</p>
                <Controller
                  control={form.control}
                  name="receiptUrl"
                  render={({ field }) => (
                    <ImageUploader
                      value={field.value}
                      onChange={field.onChange}
                      folder="receipts"
                      accept={RECEIPT_ACCEPT}
                      aspect="aspect-[3/4]"
                      label={t("expenses.receipt")}
                    />
                  )}
                />
                {form.watch("receiptUrl") && (
                  <a
                    href={form.watch("receiptUrl") ?? undefined}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    <ExternalLink className="h-3 w-3" /> {t("expenses.viewReceipt")}
                  </a>
                )}
              </div>
            </div>
            <FormField label={t("expenses.description")} htmlFor="ex-desc" error={e.description}>
              <Textarea id="ex-desc" rows={3} {...form.register("description")} />
            </FormField>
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
