"use client";

import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useT } from "@/lib/i18n";
import { toDateInput, useFormat } from "@/lib/format";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { suppliersService } from "@/services/purchasing.service";
import { supplierPaymentSchema, type SupplierPaymentValues } from "@/schemas/purchasing.schema";
import type { Money } from "@/types/api";
import type { SettlementMethod } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField, FormGrid } from "@/components/shared/form";

export const SETTLEMENT_METHODS: SettlementMethod[] = ["BANK_TRANSFER", "CASH", "CARD", "CHEQUE", "OTHER"];

export interface PayablePo {
  id: string;
  poNumber: string;
  status: string;
  receivedAmount: Money;
  paidAmount?: Money;
}

export function SupplierPaymentDialog({
  open,
  onOpenChange,
  supplierId,
  outstanding,
  purchaseOrders = [],
  defaultPurchaseOrderId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  supplierId: string;
  outstanding?: Money;
  purchaseOrders?: PayablePo[];
  defaultPurchaseOrderId?: string;
}) {
  const { t } = useT();
  const f = useFormat();
  const form = useForm<SupplierPaymentValues>({ resolver: zodResolver(supplierPaymentSchema) });
  // Only POs with received goods carry a payable
  const payable = purchaseOrders.filter((po) => po.status !== "DRAFT" && po.status !== "CANCELLED" && Number(po.receivedAmount) > 0);

  useEffect(() => {
    if (open)
      form.reset({
        amount: "",
        method: "BANK_TRANSFER",
        purchaseOrderId: defaultPurchaseOrderId ?? "",
        reference: "",
        notes: "",
        paidAt: toDateInput(new Date()),
      });
  }, [open, form, defaultPurchaseOrderId]);

  const save = useApiMutation(
    (v: SupplierPaymentValues) =>
      suppliersService.addPayment(supplierId, {
        amount: v.amount,
        method: v.method,
        purchaseOrderId: v.purchaseOrderId || undefined,
        reference: v.reference?.trim() || undefined,
        notes: v.notes?.trim() || undefined,
        paidAt: new Date(`${v.paidAt}T12:00:00`).toISOString(),
      }),
    {
      success: t("suppliers.paymentRecorded"),
      invalidate: [["suppliers"], ["purchase-orders"]],
      onSuccess: () => onOpenChange(false),
    },
  );
  const e = form.formState.errors;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{t("suppliers.recordPayment")}</DialogTitle>
          <DialogDescription>{t("suppliers.payableNote")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <FormGrid>
              <FormField
                label={t("common.amount")}
                htmlFor="sp-amount"
                error={e.amount}
                required
                hint={outstanding !== undefined ? t("suppliers.outstandingHint", { amount: f.money(outstanding) }) : undefined}
              >
                <Input id="sp-amount" dir="ltr" inputMode="decimal" placeholder="0.00" {...form.register("amount")} aria-invalid={!!e.amount} />
              </FormField>
              <FormField label={t("suppliers.paidAt")} htmlFor="sp-date" error={e.paidAt} required>
                <Input id="sp-date" type="date" {...form.register("paidAt")} />
              </FormField>
              <FormField label={t("common.method")} htmlFor="sp-method" error={e.method}>
                <NativeSelect id="sp-method" {...form.register("method")}>
                  {SETTLEMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {t(`settlementMethod.${m}`)}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              <FormField label={t("common.reference")} htmlFor="sp-ref" error={e.reference}>
                <Input id="sp-ref" dir="ltr" {...form.register("reference")} />
              </FormField>
            </FormGrid>
            <FormField label={t("suppliers.purchaseOrder")} htmlFor="sp-po" hint={t("common.optional")}>
              <NativeSelect id="sp-po" {...form.register("purchaseOrderId")}>
                <option value="">{t("suppliers.noPo")}</option>
                {payable.map((po) => (
                  <option key={po.id} value={po.id}>
                    {po.poNumber} — {f.money(Number(po.receivedAmount) - Number(po.paidAmount ?? 0))}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField label={t("common.notes")} htmlFor="sp-notes" error={e.notes}>
              <Textarea id="sp-notes" rows={2} {...form.register("notes")} />
            </FormField>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" loading={save.isPending}>
              {t("suppliers.recordPayment")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
