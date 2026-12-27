"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Banknote, CheckCircle2, Package, PackageCheck, Pencil, XCircle } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { purchaseOrdersService, type PurchaseOrderDetail } from "@/services/purchasing.service";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { MediaImage } from "@/components/shared/media-image";
import { MoneyText } from "@/components/shared/money";
import { FormField } from "@/components/shared/form";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/shared/states";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { SupplierPaymentDialog } from "@/features/suppliers/supplier-payment-dialog";

const invalidate = [["purchase-orders"], ["suppliers"], ["inventory"], ["products"]];

function ReceiveDialog({ open, onOpenChange, po }: { open: boolean; onOpenChange: (o: boolean) => void; po: PurchaseOrderDetail }) {
  const { t, pick } = useT();
  const [qty, setQty] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState("");
  const open_ = po.items.filter((i) => i.quantityRemaining > 0);

  useEffect(() => {
    if (open) {
      setQty(Object.fromEntries(po.items.map((i) => [i.id, i.quantityRemaining > 0 ? String(i.quantityRemaining) : "0"])));
      setNotes("");
    }
  }, [open, po.items]);

  const lines = open_
    .map((i) => ({ itemId: i.id, quantity: Math.floor(Number(qty[i.id] ?? 0)), max: i.quantityRemaining }))
    .filter((l) => Number.isFinite(l.quantity) && l.quantity > 0);
  const invalidLine = open_.some((i) => {
    const n = Number(qty[i.id] ?? 0);
    return !Number.isInteger(n) || n < 0 || n > i.quantityRemaining;
  });

  const receive = useApiMutation(
    () => purchaseOrdersService.receive(po.id, lines.map(({ itemId, quantity }) => ({ itemId, quantity })), notes.trim() || undefined),
    { success: t("purchases.receivedToast"), invalidate, onSuccess: () => onOpenChange(false) },
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{t("purchases.receive")}</DialogTitle>
          <DialogDescription>{t("purchases.receiveHint")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <div className="overflow-x-auto rounded-btn border border-border">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t("common.product")}</TableHead>
                  <TableHead>{t("purchases.ordered")}</TableHead>
                  <TableHead>{t("purchases.received")}</TableHead>
                  <TableHead>{t("purchases.remaining")}</TableHead>
                  <TableHead className="w-[120px]">{t("purchases.receiveNow")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {open_.map((i) => {
                  const n = Number(qty[i.id] ?? 0);
                  const bad = !Number.isInteger(n) || n < 0 || n > i.quantityRemaining;
                  return (
                    <TableRow key={i.id} className="hover:bg-transparent">
                      <TableCell>
                        <p className="font-medium">{i.product ? pick(i.product, "name") : "—"}</p>
                        <p className="text-xs text-muted-foreground" dir="ltr">
                          {i.variant ? `${pick(i.variant, "title")} · ${i.variant.sku}` : i.product?.sku}
                        </p>
                      </TableCell>
                      <TableCell className="tabular">{i.quantityOrdered}</TableCell>
                      <TableCell className="tabular">{i.quantityReceived}</TableCell>
                      <TableCell className="tabular">{i.quantityRemaining}</TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          min={0}
                          max={i.quantityRemaining}
                          step={1}
                          className="h-9"
                          value={qty[i.id] ?? ""}
                          aria-invalid={bad}
                          aria-label={t("purchases.receiveNow")}
                          onChange={(e) => setQty((q) => ({ ...q, [i.id]: e.target.value }))}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => setQty(Object.fromEntries(open_.map((i) => [i.id, String(i.quantityRemaining)])))}>
              {t("purchases.receiveAll")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setQty(Object.fromEntries(open_.map((i) => [i.id, "0"])))}>
              {t("common.clearFilters")}
            </Button>
          </div>
          <FormField label={t("purchases.receiptNotes")} htmlFor="rcv-notes">
            <Textarea id="rcv-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
          </FormField>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            loading={receive.isPending}
            onClick={() => {
              if (invalidLine || lines.length === 0) {
                toast.error(t("purchases.nothingToReceive"));
                return;
              }
              receive.mutate(undefined);
            }}
          >
            <PackageCheck /> {t("purchases.receive")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({ open, onOpenChange, po }: { open: boolean; onOpenChange: (o: boolean) => void; po: PurchaseOrderDetail }) {
  const { t } = useT();
  const [reason, setReason] = useState("");
  const closeShort = po.status === "PARTIALLY_RECEIVED";
  useEffect(() => {
    if (open) setReason("");
  }, [open]);
  const cancel = useApiMutation(() => purchaseOrdersService.cancel(po.id, reason.trim() || undefined), {
    success: closeShort ? t("common.saved") : t("purchases.cancelled"),
    invalidate,
    onSuccess: () => onOpenChange(false),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{closeShort ? t("purchases.closeShort") : t("purchases.cancel")}</DialogTitle>
          <DialogDescription>{closeShort ? t("purchases.closeShortConfirm") : t("purchases.cancelConfirm")}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <FormField label={t("purchases.cancelReason")} htmlFor="po-cancel-reason">
            <Textarea id="po-cancel-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
          </FormField>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.back")}
          </Button>
          <Button type="button" variant="destructive" loading={cancel.isPending} onClick={() => cancel.mutate(undefined)}>
            {closeShort ? t("purchases.closeShort") : t("purchases.cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return (
    <div className={strong ? "flex justify-between gap-2 border-t border-border pt-2 text-base font-semibold" : "flex justify-between gap-2"}>
      <dt className={strong ? undefined : "text-muted-foreground"}>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function PurchaseOrderContent({ po }: { po: PurchaseOrderDetail }) {
  const { t, pick } = useT();
  const f = useFormat();
  const can = usePermission();
  const confirm = useConfirm();
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const approve = useApiMutation(() => purchaseOrdersService.approve(po.id), { success: t("purchases.approved"), invalidate });

  const canReceive = (po.status === "ORDERED" || po.status === "PARTIALLY_RECEIVED") && can(["purchases:update", "inventory:update"]);
  const canCancel = ["DRAFT", "ORDERED", "PARTIALLY_RECEIVED"].includes(po.status) && can("purchases:update");
  const outstanding = Number(po.outstandingAmount ?? 0);

  return (
    <>
      <PageHeader
        backHref="/purchase-orders"
        title={<span dir="ltr">{po.poNumber}</span>}
        description={
          po.supplier ? (
            <Link href={`/suppliers/${po.supplierId}`} className="text-primary hover:underline">
              {po.supplier.name}
            </Link>
          ) : undefined
        }
        actions={
          <>
            {po.status === "DRAFT" && can("purchases:update") && (
              <Button variant="outline" asChild>
                <Link href={`/purchase-orders/${po.id}/edit`}>
                  <Pencil /> {t("common.edit")}
                </Link>
              </Button>
            )}
            {canCancel && (
              <Button variant="outline" onClick={() => setCancelOpen(true)}>
                <XCircle /> {po.status === "PARTIALLY_RECEIVED" ? t("purchases.closeShort") : t("purchases.cancel")}
              </Button>
            )}
            {po.status === "DRAFT" && can("purchases:approve") && (
              <Button
                onClick={() =>
                  confirm.ask({
                    title: t("purchases.approve"),
                    description: t("purchases.approveConfirm"),
                    confirmLabel: t("purchases.approve"),
                    destructive: false,
                    action: () => approve.mutateAsync(undefined),
                  })
                }
              >
                <CheckCircle2 /> {t("purchases.approve")}
              </Button>
            )}
            {canReceive && (
              <Button onClick={() => setReceiveOpen(true)}>
                <PackageCheck /> {t("purchases.receive")}
              </Button>
            )}
            {can("payments:create") && outstanding > 0 && (
              <Button variant="secondary" onClick={() => setPayOpen(true)}>
                <Banknote /> {t("suppliers.recordPayment")}
              </Button>
            )}
          </>
        }
      >
        <div className="mt-2">
          <StatusBadge status={po.status} />
        </div>
      </PageHeader>

      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-6">
          <Card className="overflow-hidden">
            <CardHeader className="border-b border-border pb-4">
              <CardTitle>{t("purchases.items")}</CardTitle>
            </CardHeader>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="min-w-[220px]">{t("common.product")}</TableHead>
                    <TableHead>{t("purchases.ordered")}</TableHead>
                    <TableHead>{t("purchases.received")}</TableHead>
                    <TableHead>{t("purchases.remaining")}</TableHead>
                    <TableHead>{t("purchases.unitCost")}</TableHead>
                    <TableHead>{t("common.total")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {po.items.map((i) => (
                    <TableRow key={i.id} className="hover:bg-transparent">
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-btn border border-border bg-card">
                            <MediaImage src={i.product?.images?.[0]?.url} alt="" className="h-full w-full object-cover" fallback={<Package className="h-4 w-4 text-primary" />} />
                          </div>
                          <div className="min-w-0">
                            <p className="truncate font-medium">{i.product ? pick(i.product, "name") : "—"}</p>
                            <p className="truncate text-xs text-muted-foreground" dir="ltr">
                              {i.variant ? `${pick(i.variant, "title")} · ${i.variant.sku}` : i.product?.sku}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="tabular">{i.quantityOrdered}</TableCell>
                      <TableCell className="tabular">
                        <span className={i.quantityReceived >= i.quantityOrdered ? "font-medium text-success" : undefined}>{i.quantityReceived}</span>
                      </TableCell>
                      <TableCell className="tabular">{i.quantityRemaining}</TableCell>
                      <TableCell>
                        <MoneyText value={i.unitCost} />
                      </TableCell>
                      <TableCell>
                        <MoneyText value={i.totalCost} className="font-medium" />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </Card>

          <Card className="overflow-hidden">
            <CardHeader className="border-b border-border pb-4">
              <CardTitle>{t("suppliers.payments")}</CardTitle>
            </CardHeader>
            {(po.payments ?? []).length === 0 ? (
              <EmptyState icon={Banknote} title={t("purchases.noPayments")} description={t("suppliers.payableNote")} />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{t("suppliers.paidAt")}</TableHead>
                    <TableHead>{t("common.amount")}</TableHead>
                    <TableHead>{t("common.method")}</TableHead>
                    <TableHead>{t("common.reference")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(po.payments ?? []).map((p) => (
                    <TableRow key={p.id}>
                      <TableCell>{f.date(p.paidAt)}</TableCell>
                      <TableCell>
                        <MoneyText value={p.amount} className="font-medium" />
                      </TableCell>
                      <TableCell>{t(`settlementMethod.${p.method}`)}</TableCell>
                      <TableCell>{p.reference || "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Card>

          {po.notes && (
            <Card>
              <CardHeader>
                <CardTitle>{t("common.notes")}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="whitespace-pre-line text-sm">{po.notes}</p>
              </CardContent>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>{t("common.summary")}</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="space-y-2 text-sm">
                <Row label={t("purchases.subtotal")}>
                  <MoneyText value={po.subtotal} />
                </Row>
                <Row label={t("purchases.shippingCost")}>
                  <MoneyText value={po.shippingCost} />
                </Row>
                <Row label={t("purchases.taxAmount")}>
                  <MoneyText value={po.taxAmount} />
                </Row>
                <Row label={t("purchases.total")} strong>
                  <MoneyText value={po.totalAmount} />
                </Row>
                <div className="pt-2" />
                <Row label={t("purchases.receivedAmount")}>
                  <MoneyText value={po.receivedAmount} />
                </Row>
                <Row label={t("purchases.paid")}>
                  <MoneyText value={po.paidAmount} />
                </Row>
                <Row label={t("purchases.outstanding")}>
                  <MoneyText value={po.outstandingAmount} className={outstanding > 0 ? "font-semibold text-[rgb(var(--warning))]" : undefined} />
                </Row>
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t("common.details")}</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="space-y-2 text-sm">
                <Row label={t("common.createdAt")}>{f.dateTime(po.createdAt)}</Row>
                <Row label={t("purchases.createdBy")}>{po.createdBy?.fullName ?? "—"}</Row>
                <Row label={t("purchases.orderedAt")}>{f.date(po.orderedAt)}</Row>
                <Row label={t("purchases.expectedDelivery")}>{f.date(po.expectedDelivery)}</Row>
                <Row label={t("purchases.receivedAt")}>{f.date(po.receivedAt)}</Row>
                {po.cancelledAt && <Row label={t("status.CANCELLED")}>{f.date(po.cancelledAt)}</Row>}
              </dl>
            </CardContent>
          </Card>
        </div>
      </div>

      <ReceiveDialog open={receiveOpen} onOpenChange={setReceiveOpen} po={po} />
      <CancelDialog open={cancelOpen} onOpenChange={setCancelOpen} po={po} />
      <SupplierPaymentDialog
        open={payOpen}
        onOpenChange={setPayOpen}
        supplierId={po.supplierId}
        outstanding={po.outstandingAmount}
        purchaseOrders={[po]}
        defaultPurchaseOrderId={po.id}
      />
      {confirm.dialog}
    </>
  );
}

export function PurchaseOrderDetailView({ id }: { id: string }) {
  const { t } = useT();
  const query = useQuery({ queryKey: ["purchase-orders", "detail", id], queryFn: () => purchaseOrdersService.get(id) });
  if (query.isLoading) return <PageSkeleton />;
  if (query.isError || !query.data) {
    return (
      <>
        <PageHeader backHref="/purchase-orders" title={t("purchases.title")} />
        <Card>
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        </Card>
      </>
    );
  }
  return <PurchaseOrderContent po={query.data} />;
}
