"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Printer } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { ordersService } from "@/services/sales.service";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/primitives";
import { Logo } from "@/components/shared/logo";
import { MediaImage } from "@/components/shared/media-image";
import { MoneyText } from "@/components/shared/money";
import { ErrorState, PageSkeleton } from "@/components/shared/states";
import { addressLines, balanceDue, cents, type InvoicePayload, type OrderDetail } from "./order-helpers";
import { resolveOrderPaymentLabel } from "@/features/payment-methods/payment-methods-helpers";
import { BASE_CURRENCY } from "@/lib/currency";

function normalize(data: unknown): InvoicePayload {
  const d = data as Partial<InvoicePayload> & OrderDetail;
  return d && "order" in d && d.order ? (d as InvoicePayload) : { order: d as OrderDetail };
}

export function InvoiceView({ id }: { id: string }) {
  const { t, pick, locale } = useT();
  const f = useFormat();
  const query = useQuery({ queryKey: ["orders", "invoice", id], queryFn: () => ordersService.invoice(id).then(normalize) });

  if (query.isLoading) return <PageSkeleton />;
  if (query.isError || !query.data) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;

  const { order, store, contact } = query.data;
  const currency = order.currency || BASE_CURRENCY; // orders placed before dual currency keep "SAR"
  const storeName = store ? pick(store, "storeName") : "tawreedpluse.ye";
  const storeAddress = store ? (locale === "ar" ? store.addressAr || store.addressEn : store.addressEn || store.addressAr) : null;
  const billTo = addressLines(order.shippingAddress);
  const due = balanceDue(order);

  const totals: Array<[string, string, boolean?]> = [
    [t("orders.subtotal"), order.subtotal],
    ...(cents(order.discountAmount) > 0 ? ([[t("orders.discount"), `-${order.discountAmount}`]] as Array<[string, string]>) : []),
    [t("orders.shipping"), order.shippingFee],
    ...(cents(order.paymentFeeSnapshot) > 0 ? ([[t("orders.paymentFee"), order.paymentFeeSnapshot!]] as Array<[string, string]>) : []),
    [store?.taxRatePercent !== undefined ? `${t("orders.tax")} (${f.percent(store.taxRatePercent, 2)})` : t("orders.tax"), order.taxAmount],
    [t("orders.total"), order.totalAmount, true],
    [t("orders.paid"), order.paidAmount],
    ...(cents(order.refundedAmount) > 0 ? ([[t("orders.refunded"), order.refundedAmount]] as Array<[string, string]>) : []),
    [t("orders.balanceDue"), due, true],
  ];

  return (
    <div className="mx-auto max-w-4xl">
      <div className="no-print mb-6 flex flex-wrap items-center justify-between gap-3">
        <Button asChild variant="outline">
          <Link href={`/orders/${order.id}`}>
            <ArrowLeft className="rtl-flip" /> {t("orders.backToOrder")}
          </Link>
        </Button>
        <Button onClick={() => window.print()}>
          <Printer /> {t("common.print")}
        </Button>
      </div>

      <Card className="print-area space-y-8 p-6 sm:p-10">
        <header className="flex flex-col justify-between gap-6 sm:flex-row sm:items-start">
          <div className="space-y-2">
            <MediaImage src={store?.logoUrl} alt={storeName} priority className="h-12 w-auto object-contain" fallback={<Logo />} />
            <p className="font-semibold">{storeName}</p>
            {storeAddress && <p className="max-w-xs whitespace-pre-line text-sm text-muted-foreground">{storeAddress}</p>}
            <div className="space-y-0.5 text-sm text-muted-foreground">
              {store?.vatNumber && (
                <p>
                  {t("orders.vatNumber")}: <span dir="ltr">{store.vatNumber}</span>
                </p>
              )}
              {store?.commercialRegistration && (
                <p>
                  {t("orders.crNumber")}: <span dir="ltr">{store.commercialRegistration}</span>
                </p>
              )}
              {contact?.phone && <p dir="ltr" className="text-start">{contact.phone}</p>}
              {contact?.email && <p dir="ltr" className="text-start">{contact.email}</p>}
            </div>
          </div>
          <div className="space-y-1 sm:text-end">
            <h1 className="font-display text-2xl font-semibold text-primary">{t("orders.invoiceTitle")}</h1>
            <p className="text-sm">
              {t("orders.invoiceNumber")}: <span dir="ltr" className="font-medium">{order.orderNumber}</span>
            </p>
            <p className="text-sm text-muted-foreground">
              {t("orders.issuedOn")}: {f.date(order.placedAt)}
            </p>
            <p className="text-sm text-muted-foreground">
              {t("orders.paymentMethod")}: {resolveOrderPaymentLabel(order, locale, t)}
            </p>
            <p className="text-sm text-muted-foreground">
              {t("orders.paymentStatus")}: {t(`status.${order.paymentStatus}`)}
            </p>
          </div>
        </header>

        <section className="grid gap-6 sm:grid-cols-2">
          <div>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("orders.billTo")}</h2>
            <p className="font-medium">{order.customer?.fullName ?? billTo[0] ?? "—"}</p>
            {order.customer?.email && (
              <p className="text-sm text-muted-foreground" dir="ltr" style={{ textAlign: "start" }}>
                {order.customer.email}
              </p>
            )}
          </div>
          <div>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("orders.shippingAddress")}</h2>
            {billTo.map((l, i) => (
              <p key={i} className="text-sm">
                {l}
              </p>
            ))}
          </div>
        </section>

        <table className="w-full text-sm">
          <thead>
            <tr className="border-b-2 border-primary/40 text-xs uppercase tracking-wide text-muted-foreground">
              <th className="py-2 text-start font-semibold">{t("common.product")}</th>
              <th className="py-2 text-end font-semibold">{t("orders.unitPrice")}</th>
              <th className="py-2 text-end font-semibold">{t("orders.qty")}</th>
              <th className="py-2 text-end font-semibold">{t("common.total")}</th>
            </tr>
          </thead>
          <tbody>
            {(order.items ?? []).map((it) => (
              <tr key={it.id} className="border-b border-border">
                <td className="py-3 pe-3">
                  <p className="font-medium">{pick(it, "productName")}</p>
                  <p className="text-xs text-muted-foreground">
                    <span dir="ltr">{it.sku}</span>
                    {it.variantTitle ? ` · ${it.variantTitle}` : ""}
                  </p>
                </td>
                <td className="py-3 text-end">
                  <MoneyText value={it.unitPrice} currency={currency} />
                </td>
                <td className="py-3 text-end tabular">{f.number(it.quantity)}</td>
                <td className="py-3 text-end">
                  <MoneyText value={it.totalPrice} currency={currency} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="ms-auto max-w-xs space-y-1.5 text-sm">
          {totals.map(([label, value, strong]) => (
            <div key={label} className={strong ? "flex justify-between gap-4 border-t border-border pt-1.5 font-semibold" : "flex justify-between gap-4"}>
              <span>{label}</span>
              <MoneyText value={value} currency={currency} signed={value.startsWith("-")} />
            </div>
          ))}
        </div>

        <footer className="border-t border-border pt-6 text-center text-sm text-muted-foreground">{t("orders.thankYou")}</footer>
      </Card>
    </div>
  );
}
