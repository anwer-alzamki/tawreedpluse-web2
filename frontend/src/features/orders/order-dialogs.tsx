"use client";

import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { ordersService } from "@/services/sales.service";
import { paymentMethodsService } from "@/services/payment-methods.service";
import { resolveOrderPaymentLabel } from "@/features/payment-methods/payment-methods-helpers";
import {
  cancelOrderSchema,
  orderNotesSchema,
  orderStatusSchema,
  paymentSchema,
  refundSchema,
  type CancelOrderValues,
  type OrderNotesValues,
  type OrderStatusValues,
  type PaymentValues,
  type RefundValues,
} from "@/schemas/sales.schema";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField, FormGrid, SwitchField } from "@/components/shared/form";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { allowedTransitions, balanceDue, cents, forwardTransitions, PAYMENT_METHODS, refundable, type OrderDetail } from "./order-helpers";

/** Query keys refreshed after any order mutation (stock, customer stats and dashboards depend on orders). */
export const ORDER_INVALIDATE = [["orders"], ["customers"], ["inventory"], ["products"], ["analytics"]];

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: OrderDetail;
}

// ---------------------------------------------------------------- status
export function StatusDialog({ open, onOpenChange, order }: DialogProps) {
  const { t } = useT();
  const options = forwardTransitions(order);
  const form = useForm<OrderStatusValues>({ resolver: zodResolver(orderStatusSchema) });
  useEffect(() => {
    if (open) form.reset({ status: options[0] ?? order.status, note: "", trackingNumber: order.trackingNumber ?? "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, order]);
  const status = form.watch("status");
  const save = useApiMutation(
    (v: OrderStatusValues) =>
      ordersService.updateStatus(order.id, {
        status: v.status,
        note: v.note || undefined,
        trackingNumber: v.status === "SHIPPED" ? v.trackingNumber || undefined : undefined,
      }),
    { success: t("orders.statusUpdated"), invalidate: ORDER_INVALIDATE, onSuccess: () => onOpenChange(false) },
  );
  const e = form.formState.errors;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("orders.updateStatus")}</DialogTitle>
          <DialogDescription dir="ltr" className="text-start">
            {order.orderNumber}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="contents" noValidate>
          <DialogBody className="space-y-4">
            {options.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("orders.noTransitions")}</p>
            ) : (
              <>
                <FormField label={t("orders.newStatus")} htmlFor="os-status" error={e.status} required>
                  <NativeSelect id="os-status" {...form.register("status")}>
                    {options.map((s) => (
                      <option key={s} value={s}>
                        {t(`status.${s}`)}
                      </option>
                    ))}
                  </NativeSelect>
                </FormField>
                {status === "SHIPPED" && (
                  <FormField label={t("orders.trackingNumber")} htmlFor="os-track" error={e.trackingNumber}>
                    <Input id="os-track" dir="ltr" {...form.register("trackingNumber")} />
                  </FormField>
                )}
                <FormField label={t("orders.statusNote")} htmlFor="os-note" error={e.note}>
                  <Textarea id="os-note" rows={3} {...form.register("note")} />
                </FormField>
              </>
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" loading={save.isPending} disabled={options.length === 0}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- cancel
export function CancelOrderDialog({ open, onOpenChange, order }: DialogProps) {
  const { t } = useT();
  const form = useForm<CancelOrderValues>({ resolver: zodResolver(cancelOrderSchema), defaultValues: { reason: "" } });
  useEffect(() => {
    if (open) form.reset({ reason: "" });
  }, [open, form]);
  const cancel = useApiMutation((v: CancelOrderValues) => ordersService.cancel(order.id, v.reason), {
    success: t("orders.cancelled"),
    invalidate: ORDER_INVALIDATE,
    onSuccess: () => onOpenChange(false),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("orders.cancel")}</DialogTitle>
          <DialogDescription>{t("orders.cancelConfirm")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((v) => cancel.mutate(v))} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <FormField label={t("orders.cancelReason")} htmlFor="oc-reason" error={form.formState.errors.reason} required>
              <Textarea id="oc-reason" rows={3} autoFocus {...form.register("reason")} />
            </FormField>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.back")}
            </Button>
            <Button type="submit" variant="destructive" loading={cancel.isPending}>
              {t("orders.cancel")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- payment
export function PaymentDialog({ open, onOpenChange, order }: DialogProps) {
  const { t, locale, pick } = useT();
  const f = useFormat();
  const can = usePermission();
  const due = balanceDue(order);
  const methodsQuery = useQuery({
    queryKey: ["payment-methods", "record-payment-options"],
    queryFn: () => paymentMethodsService.list({ page: 1, limit: 100, status: "ACTIVE" }),
    enabled: open && can("payment_methods:view"),
  });
  const activeMethods = methodsQuery.data?.data ?? [];
  const hasOrderOriginalInList = order.paymentMethodId
    ? activeMethods.some((m) => m.id === order.paymentMethodId)
    : false;
  const dynamicOptions = [
    ...(!hasOrderOriginalInList && order.paymentMethodId
      ? [{ id: order.paymentMethodId, label: resolveOrderPaymentLabel(order, locale, t) }]
      : []),
    ...activeMethods.map((m) => ({ id: m.id, label: pick(m, "name") || m.nameEn })),
  ];
  const useDynamicSelect = dynamicOptions.length > 0;

  const form = useForm<PaymentValues>({ resolver: zodResolver(paymentSchema) });
  useEffect(() => {
    if (open) {
      form.reset({
        amount: due,
        paymentMethodId: order.paymentMethodId ?? dynamicOptions[0]?.id ?? "",
        method: order.paymentMethod,
        transactionRef: "",
        notes: "",
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, order, dynamicOptions.length]);

  const save = useApiMutation(
    (v: PaymentValues) =>
      ordersService.recordPayment(order.id, {
        amount: v.amount,
        paymentMethodId: useDynamicSelect && v.paymentMethodId ? v.paymentMethodId : undefined,
        method: !useDynamicSelect || !v.paymentMethodId ? v.method ?? order.paymentMethod : undefined,
        transactionRef: v.transactionRef || undefined,
        notes: v.notes || undefined,
      }),
    { success: t("orders.paymentRecorded"), invalidate: ORDER_INVALIDATE, onSuccess: () => onOpenChange(false) },
  );
  const e = form.formState.errors;

  function submit(v: PaymentValues) {
    if (cents(v.amount) > cents(due)) {
      form.setError("amount", { message: t("orders.exceedsBalance") });
      return;
    }
    save.mutate(v);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("orders.recordPayment")}</DialogTitle>
          <DialogDescription>{t("orders.remainingDue", { amount: f.money(due, order.currency) })}</DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(submit)} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <FormGrid>
              <FormField label={t("common.amount")} htmlFor="op-amount" error={e.amount} required>
                <Input id="op-amount" dir="ltr" inputMode="decimal" {...form.register("amount")} />
              </FormField>
              {useDynamicSelect ? (
                <FormField label={t("orders.paymentMethod")} htmlFor="op-method-id" error={e.paymentMethodId} required>
                  <NativeSelect id="op-method-id" {...form.register("paymentMethodId")}>
                    {dynamicOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </NativeSelect>
                </FormField>
              ) : (
                <FormField label={t("orders.paymentMethod")} htmlFor="op-method" error={e.method} required>
                  <NativeSelect id="op-method" {...form.register("method")}>
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {t(`paymentMethod.${m}`)}
                      </option>
                    ))}
                  </NativeSelect>
                </FormField>
              )}
            </FormGrid>
            <FormField label={t("orders.transactionRef")} htmlFor="op-ref" error={e.transactionRef}>
              <Input id="op-ref" dir="ltr" {...form.register("transactionRef")} />
            </FormField>
            <FormField label={t("common.notes")} htmlFor="op-notes" error={e.notes}>
              <Textarea id="op-notes" rows={2} {...form.register("notes")} />
            </FormField>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" loading={save.isPending}>
              {t("orders.recordPayment")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- refund / return
export function RefundDialog({ open, onOpenChange, order }: DialogProps) {
  const { t } = useT();
  const f = useFormat();
  const confirm = useConfirm();
  const max = refundable(order);
  const canReturn = allowedTransitions(order).includes("RETURNED");
  const form = useForm<RefundValues>({ resolver: zodResolver(refundSchema) });
  useEffect(() => {
    if (open) form.reset({ amount: max, reason: "", restock: true, markReturned: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, order]);
  const markReturned = form.watch("markReturned");
  const save = useApiMutation(
    (v: RefundValues) =>
      ordersService.refund(order.id, {
        amount: v.amount,
        reason: v.reason,
        markReturned: canReturn ? v.markReturned : false,
        restock: canReturn && v.markReturned ? v.restock : undefined,
      }),
    { success: t("orders.refundRecorded"), invalidate: ORDER_INVALIDATE, onSuccess: () => onOpenChange(false) },
  );
  const e = form.formState.errors;

  function submit(v: RefundValues) {
    if (cents(v.amount) > cents(max)) {
      form.setError("amount", { message: t("orders.exceedsRefundable") });
      return;
    }
    confirm.ask({
      title: t("orders.refund"),
      description: `${f.money(v.amount, order.currency)} · ${order.orderNumber}${v.markReturned ? ` · ${t("orders.markReturned")}` : ""}`,
      confirmLabel: t("common.confirm"),
      action: () => save.mutateAsync(v),
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("orders.refund")}</DialogTitle>
          <DialogDescription>{t("orders.refundable", { amount: f.money(max, order.currency) })}</DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(submit)} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <FormField label={t("orders.refundAmount")} htmlFor="or-amount" error={e.amount} required>
              <Input id="or-amount" dir="ltr" inputMode="decimal" {...form.register("amount")} />
            </FormField>
            <FormField label={t("orders.refundReason")} htmlFor="or-reason" error={e.reason} required>
              <Textarea id="or-reason" rows={2} {...form.register("reason")} />
            </FormField>
            {canReturn && <SwitchField control={form.control} name="markReturned" label={t("orders.markReturned")} description={t("orders.markReturnedHint")} />}
            {canReturn && markReturned && (
              <SwitchField control={form.control} name="restock" label={t("orders.restock")} description={t("orders.restockHint")} />
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" variant="destructive" loading={save.isPending}>
              {t("orders.refund")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
      {confirm.dialog}
    </Dialog>
  );
}

// ---------------------------------------------------------------- notes
export function NotesDialog({ open, onOpenChange, order }: DialogProps) {
  const { t } = useT();
  const form = useForm<OrderNotesValues>({ resolver: zodResolver(orderNotesSchema) });
  useEffect(() => {
    if (open) form.reset({ adminNotes: order.adminNotes ?? "", trackingNumber: order.trackingNumber ?? "" });
  }, [open, order, form]);
  const save = useApiMutation(
    (v: OrderNotesValues) => ordersService.updateNotes(order.id, { adminNotes: v.adminNotes ?? "", trackingNumber: v.trackingNumber || undefined }),
    { success: t("orders.notesSaved"), invalidate: [["orders"]], onSuccess: () => onOpenChange(false) },
  );
  const e = form.formState.errors;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("orders.editNotes")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <FormField label={t("orders.trackingNumber")} htmlFor="on-track" error={e.trackingNumber}>
              <Input id="on-track" dir="ltr" {...form.register("trackingNumber")} />
            </FormField>
            <FormField label={t("orders.adminNotes")} htmlFor="on-notes" error={e.adminNotes}>
              <Textarea id="on-notes" rows={5} {...form.register("adminNotes")} />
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
