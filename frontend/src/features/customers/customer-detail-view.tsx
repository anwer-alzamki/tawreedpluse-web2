"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { ColumnDef } from "@tanstack/react-table";
import { CheckCircle2, CircleDollarSign, Mail, MapPin, Pencil, Phone, ShoppingBag, StickyNote, Trash2, TrendingUp, UserRound, UserX } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { ApiError } from "@/lib/api-client";
import { useListParams } from "@/hooks/use-list-params";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { customersService } from "@/services/sales.service";
import { customerNoteSchema, type CustomerNoteValues } from "@/schemas/sales.schema";
import type { Customer, CustomerStatus, Order } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/menus";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable } from "@/components/shared/data-table";
import { StatusBadge } from "@/components/shared/status-badge";
import { StatCard } from "@/components/shared/stat-card";
import { MoneyText } from "@/components/shared/money";
import { FormField } from "@/components/shared/form";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { CardSkeleton, EmptyState, ErrorState, PageSkeleton } from "@/components/shared/states";
import { CustomerAvatar, CustomerDialog, SegmentBadge } from "./customer-shared";

function CustomerOrders({ customerId }: { customerId: string }) {
  const { t } = useT();
  const f = useFormat();
  const router = useRouter();
  const list = useListParams({ limit: 10 });
  const query = useQuery({
    queryKey: ["customers", customerId, "orders", list.query],
    queryFn: () => customersService.orders(customerId, list.query),
    placeholderData: keepPreviousData,
  });
  const columns = useMemo<ColumnDef<Order, unknown>[]>(
    () => [
      {
        id: "orderNumber",
        header: t("orders.orderNumber"),
        enableSorting: false,
        cell: ({ row }) => (
          <Link href={`/orders/${row.original.id}`} className="font-medium text-primary hover:underline" dir="ltr" onClick={(e) => e.stopPropagation()}>
            {row.original.orderNumber}
          </Link>
        ),
      },
      { id: "placedAt", header: t("orders.placedAt"), enableSorting: false, cell: ({ row }) => f.dateTime(row.original.placedAt) },
      {
        id: "items",
        header: t("orders.items"),
        enableSorting: false,
        cell: ({ row }) => f.number(row.original.itemCount ?? row.original._count?.items ?? row.original.items?.length ?? 0),
      },
      { id: "total", header: t("orders.total"), enableSorting: false, cell: ({ row }) => <MoneyText value={row.original.totalAmount} currency={row.original.currency} /> },
      { id: "paymentStatus", header: t("orders.paymentStatus"), enableSorting: false, cell: ({ row }) => <StatusBadge status={row.original.paymentStatus} /> },
      { id: "status", header: t("common.status"), enableSorting: false, cell: ({ row }) => <StatusBadge status={row.original.status} /> },
    ],
    [t, f],
  );
  return (
    <DataTable
      columns={columns}
      data={query.data?.data}
      meta={query.data?.meta}
      isLoading={query.isLoading}
      isError={query.isError}
      error={query.error}
      onRetry={() => query.refetch()}
      page={list.page}
      onPageChange={list.setPage}
      limit={list.limit}
      onLimitChange={list.setLimit}
      onRowClick={(o) => router.push(`/orders/${o.id}`)}
      emptyTitle={t("customers.noOrders")}
    />
  );
}

function CustomerNotes({ customerId }: { customerId: string }) {
  const { t } = useT();
  const f = useFormat();
  const can = usePermission();
  const query = useQuery({ queryKey: ["customers", customerId, "notes"], queryFn: () => customersService.notes(customerId) });
  const form = useForm<CustomerNoteValues>({ resolver: zodResolver(customerNoteSchema), defaultValues: { body: "" } });
  const add = useApiMutation((v: CustomerNoteValues) => customersService.addNote(customerId, v.body), {
    success: t("customers.noteAdded"),
    invalidate: [["customers", customerId, "notes"]],
    onSuccess: () => form.reset({ body: "" }),
  });

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <Card>
        <CardContent className="pt-5">
          {query.isLoading ? (
            <CardSkeleton rows={3} className="border-0 p-0 shadow-none" />
          ) : query.isError ? (
            <ErrorState error={query.error} onRetry={() => query.refetch()} />
          ) : !query.data?.length ? (
            <EmptyState icon={StickyNote} title={t("customers.noNotes")} />
          ) : (
            <ul className="divide-y divide-border">
              {query.data.map((n) => (
                <li key={n.id} className="py-3 first:pt-0 last:pb-0">
                  <p className="whitespace-pre-line text-sm">{n.body}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {n.author?.fullName ?? t("orders.system")} · {f.dateTime(n.createdAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {can("customers:update") && (
        <Card className="h-fit">
          <CardHeader>
            <CardTitle>{t("customers.addNote")}</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={form.handleSubmit((v) => add.mutate(v))} className="space-y-3" noValidate>
              <FormField htmlFor="cn-body" error={form.formState.errors.body}>
                <Textarea id="cn-body" rows={4} placeholder={t("customers.notePlaceholder")} {...form.register("body")} aria-label={t("customers.addNote")} />
              </FormField>
              <Button type="submit" loading={add.isPending} className="w-full">
                {t("customers.addNote")}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Addresses({ customer }: { customer: Customer }) {
  const { t } = useT();
  const addresses = customer.addresses ?? [];
  if (!addresses.length) return <EmptyState icon={MapPin} title={t("customers.noAddresses")} />;
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {addresses.map((a) => (
        <Card key={a.id} className="p-5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="font-semibold">{a.title}</p>
            {a.isDefault && <Badge variant="default">{t("customers.default")}</Badge>}
          </div>
          <div className="space-y-0.5 text-sm text-muted-foreground">
            <p className="text-foreground">{a.recipientName}</p>
            <p dir="ltr" style={{ textAlign: "start" }}>
              {a.phone}
            </p>
            <p>{[a.street, a.buildingNo].filter(Boolean).join(" ")}</p>
            <p>{[a.district, a.city].filter(Boolean).join(", ")}</p>
            <p>{[a.postalCode, a.country].filter(Boolean).join(" ")}</p>
            {a.notes && <p className="pt-1 italic">{a.notes}</p>}
          </div>
        </Card>
      ))}
    </div>
  );
}

export function CustomerDetailView({ id }: { id: string }) {
  const { t } = useT();
  const f = useFormat();
  const can = usePermission();
  const router = useRouter();
  const confirm = useConfirm();
  const [editOpen, setEditOpen] = useState(false);
  const query = useQuery({ queryKey: ["customers", id], queryFn: () => customersService.get(id) });
  const setStatus = useApiMutation((status: CustomerStatus) => customersService.setStatus(id, status), {
    success: t("customers.statusUpdated"),
    invalidate: [["customers"]],
  });
  const remove = useApiMutation(() => customersService.remove(id), {
    success: t("common.deleted"),
    invalidate: [["customers"]],
    onSuccess: () => router.replace("/customers"),
  });

  if (query.isLoading) return <PageSkeleton />;
  if (query.isError || !query.data) {
    if (query.error instanceof ApiError && query.error.status === 404) {
      return (
        <EmptyState
          icon={UserRound}
          title={t("customers.notFound")}
          className="py-24"
          action={
            <Button asChild variant="outline">
              <Link href="/customers">{t("common.back")}</Link>
            </Button>
          }
        />
      );
    }
    return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  }

  const c = query.data;
  const stats = c.stats ?? {};
  const totalSpend = stats.totalSpend ?? c.totalSpend;
  const orderCount = stats.orderCount ?? c.orderCount;
  const aov = stats.averageOrderValue ?? (orderCount ? (Number(totalSpend) / orderCount).toFixed(2) : "0");

  return (
    <>
      <PageHeader
        backHref="/customers"
        title={c.fullName}
        description={`${t("customers.registered")}: ${f.date(c.createdAt)}`}
        actions={
          <>
            {can("customers:update") && (
              <>
                <Button variant="outline" onClick={() => setEditOpen(true)}>
                  <Pencil /> {t("common.edit")}
                </Button>
                {c.status === "ACTIVE" ? (
                  <Button
                    variant="outline"
                    loading={setStatus.isPending}
                    onClick={() =>
                      confirm.ask({ description: t("customers.suspendConfirm"), confirmLabel: t("customers.suspend"), action: () => setStatus.mutateAsync("SUSPENDED") })
                    }
                  >
                    <UserX /> {t("customers.suspend")}
                  </Button>
                ) : (
                  <Button variant="success" loading={setStatus.isPending} onClick={() => setStatus.mutate("ACTIVE")}>
                    <CheckCircle2 /> {t("customers.activate")}
                  </Button>
                )}
              </>
            )}
            {can("customers:delete") && (
              <Button
                variant="outline"
                className="text-destructive hover:text-destructive"
                onClick={() => confirm.ask({ description: t("customers.deleteConfirm"), confirmLabel: t("common.delete"), action: () => remove.mutateAsync() })}
              >
                <Trash2 /> {t("common.delete")}
              </Button>
            )}
          </>
        }
      >
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <StatusBadge status={c.status} />
          <SegmentBadge segment={c.segment} />
        </div>
      </PageHeader>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard index={0} label={t("customers.totalSpend")} value={<MoneyText value={totalSpend} />} icon={CircleDollarSign} />
        <StatCard index={1} label={t("customers.orderCount")} value={f.number(orderCount)} icon={ShoppingBag} tone="info" />
        <StatCard index={2} label={t("customers.aov")} value={<MoneyText value={aov} />} icon={TrendingUp} tone="success" />
        <StatCard
          index={3}
          label={t("customers.lastOrder")}
          value={f.date(stats.lastOrderAt ?? c.lastOrderAt)}
          icon={ShoppingBag}
          tone="warning"
          hint={
            stats.deliveredOrders !== undefined || stats.cancelledOrders !== undefined
              ? `${t("customers.deliveredOrders")}: ${f.number(stats.deliveredOrders ?? 0)} · ${t("customers.cancelledOrders")}: ${f.number(stats.cancelledOrders ?? 0)}`
              : undefined
          }
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
        <Card className="h-fit">
          <CardContent className="space-y-4 pt-6">
            <div className="flex flex-col items-center gap-3 text-center">
              <CustomerAvatar customer={c} className="h-20 w-20 text-lg" />
              <div>
                <p className="font-semibold">{c.fullName}</p>
                {c.city && <p className="text-sm text-muted-foreground">{c.city}</p>}
              </div>
            </div>
            <div className="space-y-2.5 border-t border-border pt-4 text-sm">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("customers.contact")}</p>
              {c.email && (
                <p className="flex items-center gap-2">
                  <Mail className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  <a href={`mailto:${c.email}`} className="truncate hover:text-primary" dir="ltr">
                    {c.email}
                  </a>
                </p>
              )}
              <p className="flex items-center gap-2">
                <Phone className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <a href={`tel:${c.phone}`} className="hover:text-primary" dir="ltr">
                  {c.phone}
                </a>
              </p>
            </div>
            <dl className="space-y-2 border-t border-border pt-4 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">{t("customers.registered")}</dt>
                <dd>{f.date(c.createdAt)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">{t("customers.lastLogin")}</dt>
                <dd>{c.lastLoginAt ? f.relative(c.lastLoginAt) : t("customers.never")}</dd>
              </div>
            </dl>
          </CardContent>
        </Card>

        <Tabs defaultValue="orders" className="min-w-0">
          <TabsList>
            <TabsTrigger value="orders">
              <ShoppingBag /> {t("customers.orders")}
            </TabsTrigger>
            <TabsTrigger value="addresses">
              <MapPin /> {t("customers.addresses")}
            </TabsTrigger>
            <TabsTrigger value="notes">
              <StickyNote /> {t("customers.notes")}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="orders">
            <CustomerOrders customerId={c.id} />
          </TabsContent>
          <TabsContent value="addresses">
            <Addresses customer={c} />
          </TabsContent>
          <TabsContent value="notes">
            <CustomerNotes customerId={c.id} />
          </TabsContent>
        </Tabs>
      </div>

      <CustomerDialog open={editOpen} onOpenChange={setEditOpen} customer={c} />
      {confirm.dialog}
    </>
  );
}
