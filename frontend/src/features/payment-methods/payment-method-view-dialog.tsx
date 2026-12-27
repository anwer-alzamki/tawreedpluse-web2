"use client";

import { Building2, CheckCircle2, CreditCard, Globe, Landmark, Pencil, RotateCcw, ShieldCheck, Wallet, XCircle } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { usePermission } from "@/hooks/use-permission";
import type { DynamicPaymentMethod } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/primitives";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { MediaImage } from "@/components/shared/media-image";
import { StatusBadge } from "@/components/shared/status-badge";
import { MoneyText } from "@/components/shared/money";
import { formatFeeSummary } from "./payment-methods-helpers";

interface PaymentMethodViewDialogProps {
  method: DynamicPaymentMethod | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEdit?: (method: DynamicPaymentMethod) => void;
  onRestore?: (method: DynamicPaymentMethod) => void;
}

function DetailRow({ label, value, dir }: { label: string; value: React.ReactNode; dir?: "ltr" | "rtl" }) {
  return (
    <div className="space-y-0.5 rounded-xl border border-border/70 bg-muted/25 px-3 py-2.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm font-medium text-foreground" dir={dir}>
        {value}
      </dd>
    </div>
  );
}

export function PaymentMethodViewDialog({
  method,
  open,
  onOpenChange,
  onEdit,
  onRestore,
}: PaymentMethodViewDialogProps) {
  const { t, locale, pick } = useT();
  const f = useFormat();
  const can = usePermission();

  if (!method) return null;

  const localizedName = pick(method, "name") || method.nameEn;
  const providerName = pick(method, "providerName");
  const feeSummary = formatFeeSummary(method.feeType, method.feeValue, t("paymentMethods.freeFee"));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <div className="flex items-start gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/50">
              <MediaImage
                src={method.logoUrl}
                alt={localizedName}
                className="h-full w-full object-contain p-1"
                fallback={<CreditCard className="h-5 w-5 text-primary" aria-hidden />}
              />
            </div>
            <div className="min-w-0 space-y-1">
              <DialogTitle className="flex flex-wrap items-center gap-2">
                <span>{localizedName}</span>
                <StatusBadge
                  status={method.isArchived ? "ARCHIVED" : method.isActive ? "ACTIVE" : "INACTIVE"}
                  label={
                    method.isArchived
                      ? t("paymentMethods.statuses.ARCHIVED")
                      : method.isActive
                        ? t("paymentMethods.statuses.ACTIVE")
                        : t("paymentMethods.statuses.DISABLED")
                  }
                />
              </DialogTitle>
              <DialogDescription className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{t(`paymentMethods.types.${method.type}`)}</Badge>
                <span className="font-mono text-xs" dir="ltr">
                  {method.code}
                </span>
                {providerName && <span>· {providerName}</span>}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <DialogBody className="space-y-5">
          {/* Customer availability banner */}
          <div
            className={
              method.isCustomerAvailable
                ? "flex items-center justify-between gap-3 rounded-xl border border-success/30 bg-success-soft px-3.5 py-2.5 text-sm"
                : "flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/50 px-3.5 py-2.5 text-sm"
            }
          >
            <span className="flex items-center gap-2 font-medium">
              {method.isCustomerAvailable ? (
                <CheckCircle2 className="h-4 w-4 text-success" aria-hidden />
              ) : (
                <XCircle className="h-4 w-4 text-muted-foreground" aria-hidden />
              )}
              {method.isCustomerAvailable
                ? t("paymentMethods.customerAvailable")
                : t("paymentMethods.customerUnavailable")}
            </span>
            <span className="text-xs text-muted-foreground">
              {t("paymentMethods.usageSummary", {
                orders: f.number(method.ordersCount),
                payments: f.number(method.paymentsCount),
              })}
            </span>
          </div>

          {/* Bilingual Identity */}
          <dl className="grid gap-3 sm:grid-cols-2">
            <DetailRow label={t("paymentMethods.fields.nameAr")} value={method.nameAr} dir="rtl" />
            <DetailRow label={t("paymentMethods.fields.nameEn")} value={method.nameEn} dir="ltr" />
            {(method.providerNameAr || method.providerNameEn) && (
              <>
                <DetailRow
                  label={t("paymentMethods.fields.providerNameAr")}
                  value={method.providerNameAr || "—"}
                  dir="rtl"
                />
                <DetailRow
                  label={t("paymentMethods.fields.providerNameEn")}
                  value={method.providerNameEn || "—"}
                  dir="ltr"
                />
              </>
            )}
          </dl>

          {/* Account & Transfer Information */}
          {(method.beneficiaryName ||
            method.accountNumber ||
            method.iban ||
            method.walletNumber ||
            method.phoneNumber ||
            method.transferDetailsEn ||
            method.transferDetailsAr) && (
            <div className="space-y-2">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <Landmark className="h-3.5 w-3.5 text-primary" aria-hidden />
                {t("paymentMethods.sections.accountDetails")}
              </h4>
              <dl className="grid gap-3 sm:grid-cols-2">
                {method.beneficiaryName && (
                  <DetailRow label={t("paymentMethods.fields.beneficiaryName")} value={method.beneficiaryName} />
                )}
                {method.accountNumber && (
                  <DetailRow
                    label={t("paymentMethods.fields.accountNumber")}
                    value={<span className="font-mono">{method.accountNumber}</span>}
                    dir="ltr"
                  />
                )}
                {method.iban && (
                  <DetailRow
                    label={t("paymentMethods.fields.iban")}
                    value={<span className="font-mono">{method.iban}</span>}
                    dir="ltr"
                  />
                )}
                {method.walletNumber && (
                  <DetailRow
                    label={t("paymentMethods.fields.walletNumber")}
                    value={<span className="font-mono">{method.walletNumber}</span>}
                    dir="ltr"
                  />
                )}
                {method.phoneNumber && (
                  <DetailRow
                    label={t("paymentMethods.fields.phoneNumber")}
                    value={<span className="font-mono">{method.phoneNumber}</span>}
                    dir="ltr"
                  />
                )}
                {(method.transferDetailsAr || method.transferDetailsEn) && (
                  <DetailRow
                    label={t("paymentMethods.fields.transferDetails")}
                    value={
                      locale === "ar"
                        ? method.transferDetailsAr || method.transferDetailsEn
                        : method.transferDetailsEn || method.transferDetailsAr
                    }
                  />
                )}
              </dl>
            </div>
          )}

          {/* Fees & Conditions */}
          <div className="space-y-2">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <Globe className="h-3.5 w-3.5 text-primary" aria-hidden />
              {t("paymentMethods.sections.availabilityRules")}
            </h4>
            <dl className="grid gap-3 sm:grid-cols-2">
              <DetailRow label={t("paymentMethods.columns.fee")} value={feeSummary} />
              <DetailRow
                label={t("paymentMethods.fields.availableCities")}
                value={
                  method.availableCities.length > 0
                    ? method.availableCities.join(", ")
                    : t("paymentMethods.allCitiesLabel")
                }
              />
              <DetailRow
                label={t("paymentMethods.fields.allowedDeliveryMethods")}
                value={
                  method.allowedDeliveryMethods.length > 0
                    ? method.allowedDeliveryMethods.map((dm) => t(`delivery.methods.${dm}.title`)).join(" · ")
                    : t("paymentMethods.allDeliveryMethodsLabel")
                }
              />
              <DetailRow
                label={t("paymentMethods.fields.orderAmountRange")}
                value={
                  method.minOrderAmount || method.maxOrderAmount ? (
                    <span className="flex flex-wrap items-center gap-1">
                      {method.minOrderAmount ? <MoneyText value={method.minOrderAmount} currency="YER" /> : "0"}
                      <span>–</span>
                      {method.maxOrderAmount ? <MoneyText value={method.maxOrderAmount} currency="YER" /> : "∞"}
                    </span>
                  ) : (
                    t("paymentMethods.noAmountLimit")
                  )
                }
              />
            </dl>
            <div className="flex flex-wrap gap-2 pt-1">
              {method.requiresTransferProof && (
                <Badge variant="info">
                  <ShieldCheck className="h-3 w-3" aria-hidden /> {t("paymentMethods.fields.requiresTransferProof")}
                </Badge>
              )}
              {method.autoMarkPaidOnDelivery && (
                <Badge variant="violet">
                  <Wallet className="h-3 w-3" aria-hidden /> {t("paymentMethods.fields.autoMarkPaidOnDelivery")}
                </Badge>
              )}
              <Badge variant="outline">
                <Building2 className="h-3 w-3" aria-hidden /> {t("common.sortOrder")}: {f.number(method.sortOrder)}
              </Badge>
            </div>
          </div>

          {/* Instructions */}
          {(method.instructionsAr || method.instructionsEn) && (
            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t("paymentMethods.sections.instructions")}
              </h4>
              <div className="grid gap-3 sm:grid-cols-2">
                {method.instructionsAr && (
                  <div className="rounded-xl border border-border/70 bg-muted/25 p-3 text-sm" dir="rtl">
                    <p className="mb-1 text-xs font-medium text-muted-foreground">
                      {t("paymentMethods.fields.instructionsAr")}
                    </p>
                    <p className="whitespace-pre-line">{method.instructionsAr}</p>
                  </div>
                )}
                {method.instructionsEn && (
                  <div className="rounded-xl border border-border/70 bg-muted/25 p-3 text-sm" dir="ltr">
                    <p className="mb-1 text-xs font-medium text-muted-foreground">
                      {t("paymentMethods.fields.instructionsEn")}
                    </p>
                    <p className="whitespace-pre-line">{method.instructionsEn}</p>
                  </div>
                )}
              </div>
            </div>
          )}
        </DialogBody>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.close")}
          </Button>
          {can("payment_methods:update") && method.isArchived && onRestore && (
            <Button
              type="button"
              onClick={() => {
                onOpenChange(false);
                onRestore(method);
              }}
            >
              <RotateCcw aria-hidden /> {t("paymentMethods.restoreAction")}
            </Button>
          )}
          {can("payment_methods:update") && !method.isArchived && onEdit && (
            <Button
              type="button"
              onClick={() => {
                onOpenChange(false);
                onEdit(method);
              }}
            >
              <Pencil aria-hidden /> {t("common.edit")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
