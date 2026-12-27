"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Banknote, Building2, ClipboardList, Mail, MapPin, PackageCheck, Pencil, Phone, Plus, Receipt, Trash2, User, Wallet } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { suppliersService, type SupplierDetail } from "@/services/purchasing.service";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/menus";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { ActiveBadge, StatusBadge } from "@/components/shared/status-badge";
import { MoneyText } from "@/components/shared/money";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/shared/states";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { SupplierDialog } from "./supplier-dialog";
import { SupplierPaymentDialog } from "./supplier-payment-dialog";

function InfoRow({ icon: Icon, label, value, ltr }: { icon: React.ComponentType<{ className?: string }>; label: string; value?: string | null; ltr?: boolean }) {
  return (
    <div className="flex items-start gap-3">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="break-words text-sm" dir={ltr && value ? "ltr" : undefined}>
          {value || "—"}
        </p>
      </div>
    </div>
  );
}

function SupplierContent({ supplier }: { supplier: SupplierDetail }) {
  const { t, pick } = useT();
  const f = useFormat();
  const can = usePermission();
  const router = useRouter();
  const [edit, setEdit] = useState(false);
  const [pay, setPay] = useState(false);
  const confirm = useConfirm();
  const remove = useApiMutation(() => suppliersService.remove(supplier.id), {
    success: t("common.deleted"),
    invalidate: [["suppliers"]],
    onSuccess: () => router.push("/suppliers"),
  });
  const outstanding = Number(supplier.outstandingBalance ?? 0);

  return (
    <>
      <PageHeader
        backHref="/suppliers"
        title={supplier.name}
        description={supplier.companyName || t("suppliers.subtitle")}
        actions={
          <>
            {can("suppliers:delete") && (
              <Button
                variant="outline"
                onClick={() =>
                  confirm.ask({ description: t("suppliers.deleteConfirm"), confirmLabel: t("common.delete"), action: () => remove.mutateAsync(undefined) })
                }
              >
                <Trash2 /> {t("common.delete")}
              </Button>
            )}
            {can("suppliers:update") && (
              <Button variant="outline" onClick={() => setEdit(true)}>
                <Pencil /> {t("common.edit")}
              </Button>
            )}
            {can("purchases:create") && (
              <Button variant="secondary" asChild>
                <Link href={`/purchase-orders/new?supplierId=${supplier.id}`}>
                  <ClipboardList /> {t("purchases.new")}
                </Link>
              </Button>
            )}
            {can("payments:create") && (
              <Button onClick={() => setPay(true)} disabled={outstanding <= 0}>
                <Banknote /> {t("suppliers.recordPayment")}
              </Button>
            )}
          </>
        }
      >
        <div className="mt-2">
          <ActiveBadge active={supplier.isActive} />
        </div>
      </PageHeader>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard index={0} label={t("suppliers.totalOrdered")} value={<MoneyText value={supplier.totalOrdered} />} icon={ClipboardList} tone="info" />
        <StatCard index={1} label={t("suppliers.totalReceived")} value={<MoneyText value={supplier.totalPurchased} />} icon={PackageCheck} tone="primary" />
        <StatCard index={2} label={t("suppliers.totalPaid")} value={<MoneyText value={supplier.totalPaid} />} icon={Wallet} tone="success" />
        <StatCard
          index={3}
          label={t("suppliers.outstanding")}
          value={<MoneyText value={supplier.outstandingBalance} />}
          icon={Receipt}
          tone={outstanding > 0 ? "warning" : "success"}
        />
      </div>
      <p className="-mt-3 mb-6 text-xs text-muted-foreground">{t("suppliers.payableNote")}</p>

      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <Card className="h-fit">
          <CardHeader>
            <CardTitle>{t("suppliers.contact")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <InfoRow icon={User} label={t("suppliers.contactPerson")} value={supplier.contactPerson} />
            <InfoRow icon={Phone} label={t("common.phone")} value={supplier.phone} ltr />
            <InfoRow icon={Mail} label={t("common.email")} value={supplier.email} ltr />
            <InfoRow icon={MapPin} label={t("common.address")} value={[supplier.address, supplier.city, supplier.country].filter(Boolean).join("، ")} />
            <InfoRow icon={Building2} label={t("suppliers.taxNumber")} value={supplier.taxNumber} ltr />
            {supplier.notes && (
              <div className="rounded-btn bg-muted/60 p-3 text-sm">
                <p className="mb-1 text-xs text-muted-foreground">{t("common.notes")}</p>
                <p className="whitespace-pre-line">{supplier.notes}</p>
              </div>
            )}
          </CardContent>
        </Card>

        <Tabs defaultValue="orders" className="min-w-0">
          <TabsList>
            <TabsTrigger value="orders">{t("suppliers.purchaseHistory")}</TabsTrigger>
            <TabsTrigger value="payments">{t("suppliers.payments")}</TabsTrigger>
            <TabsTrigger value="products">{t("suppliers.productsSupplied")}</TabsTrigger>
          </TabsList>

          <TabsContent value="orders">
            <Card className="overflow-hidden">
              {supplier.purchaseOrders.length === 0 ? (
                <EmptyState icon={ClipboardList} title={t("suppliers.noPurchaseOrders")} />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>{t("purchases.poNumber")}</TableHead>
                      <TableHead>{t("common.status")}</TableHead>
                      <TableHead>{t("purchases.total")}</TableHead>
                      <TableHead>{t("purchases.receivedAmount")}</TableHead>
                      <TableHead>{t("purchases.paid")}</TableHead>
                      <TableHead>{t("common.createdAt")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {supplier.purchaseOrders.map((po) => (
                      <TableRow key={po.id} className="cursor-pointer" onClick={() => router.push(`/purchase-orders/${po.id}`)}>
                        <TableCell className="font-medium" dir="ltr">
                          <Link href={`/purchase-orders/${po.id}`} className="text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
                            {po.poNumber}
                          </Link>
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={po.status} />
                        </TableCell>
                        <TableCell>
                          <MoneyText value={po.totalAmount} />
                        </TableCell>
                        <TableCell>
                          <MoneyText value={po.receivedAmount} />
                        </TableCell>
                        <TableCell>
                          <MoneyText value={po.paidAmount} />
                        </TableCell>
                        <TableCell>{f.date(po.createdAt)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Card>
          </TabsContent>

          <TabsContent value="payments">
            <Card className="overflow-hidden">
              {supplier.payments.length === 0 ? (
                <EmptyState
                  icon={Wallet}
                  title={t("suppliers.noPayments")}
                  action={
                    can("payments:create") && outstanding > 0 ? (
                      <Button size="sm" onClick={() => setPay(true)}>
                        <Plus /> {t("suppliers.recordPayment")}
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>{t("suppliers.paidAt")}</TableHead>
                      <TableHead>{t("common.amount")}</TableHead>
                      <TableHead>{t("common.method")}</TableHead>
                      <TableHead>{t("suppliers.purchaseOrder")}</TableHead>
                      <TableHead>{t("common.reference")}</TableHead>
                      <TableHead>{t("common.user")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {supplier.payments.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell>{f.date(p.paidAt)}</TableCell>
                        <TableCell>
                          <MoneyText value={p.amount} className="font-medium" />
                        </TableCell>
                        <TableCell>{t(`settlementMethod.${p.method}`)}</TableCell>
                        <TableCell dir="ltr">
                          {p.purchaseOrder ? (
                            <Link href={`/purchase-orders/${p.purchaseOrder.id}`} className="text-primary hover:underline">
                              {p.purchaseOrder.poNumber}
                            </Link>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell>
                          <span title={p.notes ?? undefined}>{p.reference || "—"}</span>
                        </TableCell>
                        <TableCell>{p.recordedBy?.fullName ?? "—"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Card>
          </TabsContent>

          <TabsContent value="products">
            <Card className="overflow-hidden">
              {supplier.productsSupplied.length === 0 ? (
                <EmptyState icon={PackageCheck} title={t("suppliers.noProducts")} />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>{t("common.product")}</TableHead>
                      <TableHead>{t("purchases.received")}</TableHead>
                      <TableHead>{t("suppliers.lastUnitCost")}</TableHead>
                      <TableHead>{t("common.date")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {supplier.productsSupplied.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell>
                          <p className="font-medium">{pick(p, "name")}</p>
                          <p className="text-xs text-muted-foreground" dir="ltr">
                            {p.sku}
                          </p>
                        </TableCell>
                        <TableCell className="tabular">{f.number(p.quantity)}</TableCell>
                        <TableCell>
                          <MoneyText value={p.lastUnitCost} />
                        </TableCell>
                        <TableCell>{f.date(p.lastPurchasedAt)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      <SupplierDialog open={edit} onOpenChange={setEdit} supplier={supplier} />
      <SupplierPaymentDialog
        open={pay}
        onOpenChange={setPay}
        supplierId={supplier.id}
        outstanding={supplier.outstandingBalance}
        purchaseOrders={supplier.purchaseOrders}
      />
      {confirm.dialog}
    </>
  );
}

export function SupplierDetailView({ id }: { id: string }) {
  const { t } = useT();
  const query = useQuery({ queryKey: ["suppliers", "detail", id], queryFn: () => suppliersService.get(id) });
  if (query.isLoading) return <PageSkeleton />;
  if (query.isError || !query.data) {
    return (
      <>
        <PageHeader backHref="/suppliers" title={t("suppliers.title")} />
        <Card>
          <ErrorState error={query.error ?? t("suppliers.notFound")} onRetry={() => query.refetch()} />
        </Card>
      </>
    );
  }
  return <SupplierContent supplier={query.data} />;
}
