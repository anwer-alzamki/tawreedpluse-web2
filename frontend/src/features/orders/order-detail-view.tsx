"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Ban, CircleDollarSign, Mail, MapPin, Package, Pencil, Phone, Printer, RefreshCcw, RotateCcw, User } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { ApiError } from "@/lib/api-client";
import { usePermission } from "@/hooks/use-permission";
import { ordersService } from "@/services/sales.service";
import type { OrderStatusHistory, Payment } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardContent, CardHeader, CardTitle, Separator } from "@/components/ui/primitives";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { MoneyText } from "@/components/shared/money";
import { MediaImage } from "@/components/shared/media-image";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/shared/states";
import { addressLines, allowedTransitions, balanceDue, cents, forwardTransitions, refundable, type OrderDetail } from "./order-helpers";
import { CancelOrderDialog, NotesDialog, PaymentDialog, RefundDialog, StatusDialog } from "./order-dialogs";
import {
  primaryMethodAccount,
  resolveOrderPaymentLabel,
  resolvePaymentTransactionLabel,
} from "@/features/payment-methods/payment-methods-helpers";
import { formatRate } from "@/lib/currency";

type DialogKind = "status" | "cancel" | "payment" | "refund" | "notes" | null;

function SummaryRow({ label, value, strong, muted }: { label: string; value: React.ReactNode; strong?: boolean; muted?: boolean }) {
  return (
    <div className={cn("flex items-center justify-between gap-4 py-1.5 text-sm", strong && "text-base font-semibold", muted && "text-muted-foreground")}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

function Timeline({ history }: { history: OrderStatusHistory[] }) {
  const { t } = useT();
  const f = useFormat();
  if (!history.length) return <p className="text-sm text-muted-foreground">{t("orders.noHistory")}</p>;
  return (
    <ol className="relative space-y-5 border-s border-border ps-5">
      {history.map((h) => (
        <li key={h.id} className="relative">
          <span className="absolute -start-[27px] top-1 h-3 w-3 rounded-full border-2 border-card bg-primary" aria-hidden />
          <div className="flex flex-wrap items-center gap-2">
            {h.fromStatus && (
              <>
                <StatusBadge status={h.fromStatus} />
                <span className="rtl-flip text-muted-foreground" aria-hidden>
                  →
                </span>
              </>
            )}
            <StatusBadge status={h.toStatus} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {f.dateTime(h.createdAt)} ·{" "}
            {h.actorType === "ADMIN"
              ? t("orders.byAdmin", { name: h.changedBy?.fullName ?? t("common.unknown") })
              : h.actorType === "CUSTOMER"
                ? t("orders.customer")
                : t("orders.system")}
          </p>
          {h.note && <p className="mt-1 whitespace-pre-line text-sm">{h.note}</p>}
        </li>
      ))}
    </ol>
  );
}

function PaymentsList({ payments, currency }: { payments: Payment[]; currency: string }) {
  const { t, locale } = useT();
  const f = useFormat();
  if (!payments.length) return <p className="text-sm text-muted-foreground">{t("orders.noPayments")}</p>;
  return (
    <ul className="divide-y divide-border">
      {payments.map((p) => (
        <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={p.type === "REFUND" ? "violet" : "info"}>{p.type === "REFUND" ? t("orders.refund_type") : t("orders.charge_type")}</Badge>
              <span className="text-sm font-medium">{resolvePaymentTransactionLabel(p, locale, t)}</span>
              {p.status !== "SUCCEEDED" && <StatusBadge status={p.status} />}
            </div>
            <p className="text-xs text-muted-foreground">
              {f.dateTime(p.processedAt)}
              {p.recordedBy ? ` · ${t("orders.byAdmin", { name: p.recordedBy.fullName })}` : ""}
            </p>
            {p.transactionRef && (
              <p className="text-xs text-muted-foreground" dir="ltr">
                {p.transactionRef}
              </p>
            )}
            {p.notes && <p className="text-sm">{p.notes}</p>}
          </div>
          <MoneyText value={p.type === "REFUND" ? `-${p.amount}` : p.amount} currency={p.currency || currency} signed={p.type === "REFUND"} className="font-medium" />
        </li>
      ))}
    </ul>
  );
}

export function OrderDetailView({ id }: { id: string }) {
  const { t, locale, pick } = useT();
  const f = useFormat();
  const can = usePermission();
  const [dialog, setDialog] = useState<DialogKind>(null);
  const query = useQuery({ queryKey: ["orders", "detail", id], queryFn: () => ordersService.get(id) as Promise<OrderDetail> });

  if (query.isLoading) return <PageSkeleton />;
  if (query.isError || !query.data) {
    if (query.error instanceof ApiError && query.error.status === 404) {
      return (
        <EmptyState
          icon={Package}
          title={t("orders.notFound")}
          className="py-24"
          action={
            <Button asChild variant="outline">
              <Link href="/orders">{t("common.back")}</Link>
            </Button>
          }
        />
      );
    }
    return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  }

  const order = query.data;
  const transitions = allowedTransitions(order);
  const forward = forwardTransitions(order);
  const due = balanceDue(order);
  const canRefundAmount = cents(refundable(order)) > 0;
  const canReturn = transitions.includes("RETURNED");
  const items = order.items ?? [];
  const history = [...(order.statusHistory ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const address = addressLines(order.shippingAddress);
  const close = (o: boolean) => !o && setDialog(null);

  const actions = (
    <>
      <Button asChild variant="outline">
        <Link href={`/orders/${order.id}/invoice`}>
          <Printer /> {t("orders.printInvoice")}
        </Link>
      </Button>
      {can("payments:create") && order.status !== "CANCELLED" && cents(due) > 0 && (
        <Button variant="outline" onClick={() => setDialog("payment")}>
          <CircleDollarSign /> {t("orders.recordPayment")}
        </Button>
      )}
      {can("orders:approve") && (canRefundAmount || canReturn) && (
        <Button variant="outline" onClick={() => setDialog("refund")}>
          <RotateCcw /> {t("orders.refund")}
        </Button>
      )}
      {can("orders:update") && transitions.includes("CANCELLED") && (
        <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => setDialog("cancel")}>
          <Ban /> {t("orders.cancel")}
        </Button>
      )}
      {can("orders:update") && forward.length > 0 && (
        <Button onClick={() => setDialog("status")}>
          <RefreshCcw /> {t("orders.updateStatus")}
        </Button>
      )}
    </>
  );

  return (
    <>
      <PageHeader
        backHref="/orders"
        title={
          <span dir="ltr" style={{ unicodeBidi: "isolate" }}>
            {order.orderNumber}
          </span>
        }
        description={`${t("orders.placedAt")}: ${f.dateTime(order.placedAt)}`}
        actions={actions}
      >
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <StatusBadge status={order.status} />
          <StatusBadge status={order.paymentStatus} />
          <Badge variant="outline">
            {t("orders.stockState")}: {t(`status.${order.stockState}`)}
          </Badge>
        </div>
      </PageHeader>

      {transitions.length === 0 && <p className="mb-4 rounded-btn bg-muted px-4 py-2.5 text-sm text-muted-foreground">{t("orders.noTransitions")}</p>}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {/* Items */}
          <Card className="overflow-hidden">
            <CardHeader>
              <CardTitle>
                {t("orders.items")} <span className="text-muted-foreground">({f.number(items.length)})</span>
              </CardTitle>
            </CardHeader>
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t("common.product")}</TableHead>
                  <TableHead className="text-end">{t("orders.unitPrice")}</TableHead>
                  <TableHead className="text-end">{t("orders.qty")}</TableHead>
                  <TableHead className="text-end">{t("common.total")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((it) => (
                  <TableRow key={it.id} className="hover:bg-transparent">
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-btn border border-border bg-muted">
                          <MediaImage src={it.imageUrl} alt="" className="h-full w-full object-cover" fallback={<Package className="h-5 w-5 text-muted-foreground" aria-hidden />} />
                        </div>
                        <div className="min-w-0">
                          <Link href={`/products?search=${encodeURIComponent(it.sku)}`} className="font-medium hover:text-primary hover:underline">
                            {pick(it, "productName")}
                          </Link>
                          <p className="text-xs text-muted-foreground">
                            <span dir="ltr">{it.sku}</span>
                            {it.variantTitle ? ` · ${it.variantTitle}` : ""}
                          </p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-end">
                      <MoneyText value={it.unitPrice} currency={order.currency} />
                      {it.originalCurrency && it.originalCurrency !== order.currency && it.originalUnitPrice && (
                        // Audit: the product price as entered, and the rate used when the order was placed.
                        <p className="text-xs text-muted-foreground" title={t("currency.enteredPriceHint")}>
                          <MoneyText value={it.originalUnitPrice} currency={it.originalCurrency} />
                          {order.exchangeRate ? ` · ${t("currency.rateLine", { rate: formatRate(order.exchangeRate) })}` : ""}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="text-end tabular">{f.number(it.quantity)}</TableCell>
                    <TableCell className="text-end">
                      <MoneyText value={it.totalPrice} currency={order.currency} className="font-medium" />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="border-t border-border p-5">
              <div className="ms-auto max-w-sm">
                <SummaryRow label={t("orders.subtotal")} value={<MoneyText value={order.subtotal} currency={order.currency} />} />
                {cents(order.discountAmount) > 0 && (
                  <SummaryRow
                    label={order.couponCode ? `${t("orders.discount")} (${order.couponCode})` : t("orders.discount")}
                    value={<MoneyText value={`-${order.discountAmount}`} currency={order.currency} signed />}
                  />
                )}
                <SummaryRow label={t("orders.shipping")} value={<MoneyText value={order.shippingFee} currency={order.currency} />} />
                {cents(order.paymentFeeSnapshot) > 0 && (
                  <SummaryRow label={t("orders.paymentFee")} value={<MoneyText value={order.paymentFeeSnapshot} currency={order.currency} />} />
                )}
                <SummaryRow label={t("orders.tax")} value={<MoneyText value={order.taxAmount} currency={order.currency} />} />
                <Separator className="my-2" />
                <SummaryRow strong label={t("orders.total")} value={<MoneyText value={order.totalAmount} currency={order.currency} />} />
                <SummaryRow muted label={t("orders.paid")} value={<MoneyText value={order.paidAmount} currency={order.currency} />} />
                {cents(order.refundedAmount) > 0 && (
                  <SummaryRow muted label={t("orders.refunded")} value={<MoneyText value={order.refundedAmount} currency={order.currency} />} />
                )}
                <SummaryRow
                  label={t("orders.balanceDue")}
                  value={<MoneyText value={due} currency={order.currency} className={cn("font-semibold", cents(due) > 0 && order.status !== "CANCELLED" && "text-primary")} />}
                />
              </div>
            </div>
          </Card>

          <div className="grid gap-6 xl:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>{t("orders.payments")}</CardTitle>
              </CardHeader>
              <CardContent>
                <PaymentsList payments={order.payments ?? []} currency={order.currency} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>{t("orders.timeline")}</CardTitle>
              </CardHeader>
              <CardContent>
                <Timeline history={history} />
              </CardContent>
            </Card>
          </div>
        </div>

        <div className="space-y-6">
          {/* Customer */}
          <Card>
            <CardHeader>
              <CardTitle>{t("orders.customer")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 text-sm">
              {order.customer ? (
                <>
                  <p className="flex items-center gap-2 font-medium">
                    <User className="h-4 w-4 text-muted-foreground" aria-hidden /> {order.customer.fullName}
                  </p>
                  <p className="flex items-center gap-2">
                    <Mail className="h-4 w-4 text-muted-foreground" aria-hidden />
                    <a href={`mailto:${order.customer.email}`} className="truncate hover:text-primary" dir="ltr">
                      {order.customer.email}
                    </a>
                  </p>
                  <p className="flex items-center gap-2">
                    <Phone className="h-4 w-4 text-muted-foreground" aria-hidden />
                    <a href={`tel:${order.customer.phone}`} className="hover:text-primary" dir="ltr">
                      {order.customer.phone}
                    </a>
                  </p>
                  {can("customers:view") && (
                    <Button asChild variant="secondary" size="sm" className="mt-2">
                      <Link href={`/customers/${order.customer.id}`}>{t("orders.viewCustomer")}</Link>
                    </Button>
                  )}
                </>
              ) : (
                <p className="text-muted-foreground">—</p>
              )}
            </CardContent>
          </Card>

          {/* Shipping */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-primary" aria-hidden /> {t("orders.shippingAddress")}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              {address.length ? address.map((line, i) => <p key={i} className={i === 0 ? "font-medium" : "text-muted-foreground"}>{line}</p>) : <p className="text-muted-foreground">—</p>}
            </CardContent>
          </Card>

          {/* Payment & meta */}
          <Card>
            <CardContent className="space-y-2 pt-5 text-sm">
              <SummaryRow label={t("orders.paymentMethod")} value={resolveOrderPaymentLabel(order, locale, t)} />
              <SummaryRow label={t("orders.paymentStatus")} value={<StatusBadge status={order.paymentStatus} />} />
              {order.paymentMethodSnapshot && (
                <div className="space-y-1.5 rounded-xl border border-border/80 bg-muted/30 p-3 text-xs">
                  <div className="flex items-center gap-2">
                    {order.paymentMethodSnapshot.logoUrl && (
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-card">
                        <MediaImage
                          src={order.paymentMethodSnapshot.logoUrl}
                          alt={resolveOrderPaymentLabel(order, locale, t)}
                          className="h-full w-full object-contain p-0.5"
                        />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="font-medium text-foreground">
                        {t("orders.paymentSnapshot")} · {t(`paymentMethods.types.${order.paymentMethodSnapshot.type}`)}
                      </p>
                      {(order.paymentMethodSnapshot.providerNameEn || order.paymentMethodSnapshot.providerNameAr) && (
                        <p className="truncate text-muted-foreground">
                          {locale === "ar"
                            ? order.paymentMethodSnapshot.providerNameAr || order.paymentMethodSnapshot.providerNameEn
                            : order.paymentMethodSnapshot.providerNameEn || order.paymentMethodSnapshot.providerNameAr}
                        </p>
                      )}
                    </div>
                  </div>
                  {order.paymentMethodSnapshot.beneficiaryName && (
                    <p className="text-muted-foreground">
                      <span className="font-medium text-foreground">{t("paymentMethods.fields.beneficiaryName")}:</span>{" "}
                      {order.paymentMethodSnapshot.beneficiaryName}
                    </p>
                  )}
                  {primaryMethodAccount(order.paymentMethodSnapshot) && (
                    <p className="text-muted-foreground">
                      <span className="font-medium text-foreground">{t("paymentMethods.columns.account")}:</span>{" "}
                      <span className="font-mono" dir="ltr">
                        {primaryMethodAccount(order.paymentMethodSnapshot)}
                      </span>
                    </p>
                  )}
                  {(order.paymentMethodSnapshot.instructionsAr || order.paymentMethodSnapshot.instructionsEn) && (
                    <p className="whitespace-pre-line text-muted-foreground">
                      {locale === "ar"
                        ? order.paymentMethodSnapshot.instructionsAr || order.paymentMethodSnapshot.instructionsEn
                        : order.paymentMethodSnapshot.instructionsEn || order.paymentMethodSnapshot.instructionsAr}
                    </p>
                  )}
                  {order.paymentMethodSnapshot.snapshotAt && (
                    <p className="text-[11px] text-muted-foreground/80">
                      {t("orders.snapshotCapturedAt")}: {f.dateTime(order.paymentMethodSnapshot.snapshotAt)}
                    </p>
                  )}
                </div>
              )}
              {order.couponCode && (
                <SummaryRow
                  label={t("orders.coupon")}
                  value={
                    <Badge variant="default" dir="ltr">
                      {order.couponCode}
                    </Badge>
                  }
                />
              )}
              {order.trackingNumber && <SummaryRow label={t("orders.trackingNumber")} value={<span dir="ltr">{order.trackingNumber}</span>} />}
              {order.cancellationReason && (
                <div className="pt-2">
                  <p className="text-xs font-medium text-muted-foreground">{t("orders.cancelReason")}</p>
                  <p className="whitespace-pre-line">{order.cancellationReason}</p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Notes */}
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>{t("common.notes")}</CardTitle>
              {can("orders:update") && (
                <Button variant="ghost" size="sm" onClick={() => setDialog("notes")}>
                  <Pencil /> {t("common.edit")}
                </Button>
              )}
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div>
                <p className="text-xs font-medium text-muted-foreground">{t("orders.customerNotes")}</p>
                <p className="whitespace-pre-line">{order.customerNotes || "—"}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">{t("orders.adminNotes")}</p>
                <p className="whitespace-pre-line">{order.adminNotes || "—"}</p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <StatusDialog open={dialog === "status"} onOpenChange={close} order={order} />
      <CancelOrderDialog open={dialog === "cancel"} onOpenChange={close} order={order} />
      <PaymentDialog open={dialog === "payment"} onOpenChange={close} order={order} />
      <RefundDialog open={dialog === "refund"} onOpenChange={close} order={order} />
      <NotesDialog open={dialog === "notes"} onOpenChange={close} order={order} />
    </>
  );
}
