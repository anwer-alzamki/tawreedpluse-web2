"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import type { ColumnDef } from "@tanstack/react-table";
import { AlertTriangle, Bell, CheckCheck, Check, Megaphone, PackageX, Search, Send, ShoppingBag, Tag, UserPlus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { useDebounce } from "@/hooks/use-debounce";
import { useListParams } from "@/hooks/use-list-params";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { notificationsService } from "@/services/notifications.service";
import { customersService } from "@/services/sales.service";
import type { AppNotification, NotificationType } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/primitives";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/menus";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, FilterSelect } from "@/components/shared/data-table";
import { FormField, FormGrid } from "@/components/shared/form";
import { ImageUploader } from "@/components/shared/image-uploader";
import { LoadingState } from "@/components/shared/states";

const TYPES: NotificationType[] = ["NEW_ORDER", "ORDER_STATUS", "LOW_STOCK", "OUT_OF_STOCK", "NEW_CUSTOMER", "PROMOTION", "SYSTEM"];

const TYPE_ICON: Record<NotificationType, { icon: React.ComponentType<{ className?: string }>; className: string }> = {
  NEW_ORDER: { icon: ShoppingBag, className: "bg-primary-soft text-primary" },
  ORDER_STATUS: { icon: ShoppingBag, className: "bg-[#e8f1fc] text-[#1f5fae] dark:bg-[#1c2a3d] dark:text-[#8db8f0]" },
  LOW_STOCK: { icon: AlertTriangle, className: "bg-warning-soft text-[rgb(var(--warning))]" },
  OUT_OF_STOCK: { icon: PackageX, className: "bg-destructive-soft text-destructive" },
  NEW_CUSTOMER: { icon: UserPlus, className: "bg-success-soft text-success" },
  PROMOTION: { icon: Tag, className: "bg-[#efecfb] text-[#4a3aa7] dark:bg-[#2a2440] dark:text-[#b3a9f0]" },
  SYSTEM: { icon: Bell, className: "bg-muted text-muted-foreground" },
};

/** Deep link for a notification's payload, if it points at a known entity. */
function linkFor(n: AppNotification): string | null {
  const d = (n.data ?? {}) as Record<string, unknown>;
  if (typeof d.orderId === "string") return `/orders/${d.orderId}`;
  if (typeof d.productId === "string") return `/products/${d.productId}`;
  if (typeof d.customerId === "string") return `/customers/${d.customerId}`;
  return null;
}

// ---------------------------------------------------------------- push dialog
const pushSchema = z
  .object({
    audience: z.enum(["all", "one"]),
    customerId: z.string().optional(),
    titleEn: z.string().trim().min(2).max(120),
    titleAr: z.string().trim().min(2).max(120),
    bodyEn: z.string().trim().min(2).max(500),
    bodyAr: z.string().trim().min(2).max(500),
    imageUrl: z.string().nullable().optional(),
  })
  .refine((v) => v.audience === "all" || !!v.customerId, { path: ["customerId"], message: "Select a customer" });
type PushValues = z.infer<typeof pushSchema>;

const PUSH_EMPTY: PushValues = { audience: "all", customerId: "", titleEn: "", titleAr: "", bodyEn: "", bodyAr: "", imageUrl: null };

type CustomerOption = { id: string; fullName: string; email: string; phone: string };

function CustomerSearch({ value, onChange, invalid }: { value: CustomerOption | null; onChange: (c: CustomerOption | null) => void; invalid?: boolean }) {
  const { t } = useT();
  const [term, setTerm] = useState("");
  const search = useDebounce(term, 300);
  const query = useQuery({
    queryKey: ["customers", "picker", search],
    queryFn: () => customersService.list({ search, limit: 8 }),
    enabled: !value && search.length >= 2,
  });
  if (value) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-btn border border-border px-3 py-2 text-sm">
        <div className="min-w-0">
          <p className="truncate font-medium">{value.fullName}</p>
          <p className="truncate text-xs text-muted-foreground" dir="ltr">
            {value.email} · {value.phone}
          </p>
        </div>
        <Button type="button" variant="ghost" size="icon-sm" onClick={() => onChange(null)} aria-label={t("common.remove")}>
          <X />
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          id="push-customer"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder={t("notifications.customerSearch")}
          className="ps-9"
          aria-invalid={invalid}
        />
      </div>
      {search.length >= 2 && (
        <div className="max-h-48 overflow-y-auto rounded-btn border border-border scrollbar-thin">
          {query.isLoading ? (
            <LoadingState className="py-4" />
          ) : query.isError ? (
            <p className="p-3 text-sm text-destructive">{t("common.errorBody")}</p>
          ) : !query.data?.data.length ? (
            <p className="p-3 text-center text-sm text-muted-foreground">{t("common.noResults")}</p>
          ) : (
            query.data.data.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => onChange({ id: c.id, fullName: c.fullName, email: c.email, phone: c.phone })}
                className="block w-full border-b border-border px-3 py-2 text-start text-sm last:border-0 hover:bg-accent"
              >
                <span className="font-medium">{c.fullName}</span>
                <span className="block text-xs text-muted-foreground" dir="ltr">
                  {c.email} · {c.phone}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function PushDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useT();
  const [customer, setCustomer] = useState<CustomerOption | null>(null);
  const form = useForm<PushValues>({ resolver: zodResolver(pushSchema), defaultValues: PUSH_EMPTY });
  useEffect(() => {
    if (open) {
      form.reset(PUSH_EMPTY);
      setCustomer(null);
    }
  }, [open, form]);
  const audience = useWatch({ control: form.control, name: "audience" });

  const send = useApiMutation(
    (v: PushValues) =>
      notificationsService.push({
        titleEn: v.titleEn,
        titleAr: v.titleAr,
        bodyEn: v.bodyEn,
        bodyAr: v.bodyAr,
        imageUrl: v.imageUrl || undefined,
        customerIds: v.audience === "one" && v.customerId ? [v.customerId] : undefined,
      }),
    { success: t("notifications.sent"), invalidate: [["notifications"]], onSuccess: () => onOpenChange(false) },
  );
  const e = form.formState.errors;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{t("notifications.sendPush")}</DialogTitle>
          <DialogDescription>{t("notifications.pushHint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((v) => send.mutate(v))} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <FormField label={t("notifications.audience")}>
              <Controller
                control={form.control}
                name="audience"
                render={({ field }) => (
                  <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t("notifications.audience")}>
                    {(["all", "one"] as const).map((a) => (
                      <button
                        key={a}
                        type="button"
                        role="radio"
                        aria-checked={field.value === a}
                        onClick={() => field.onChange(a)}
                        className={cn(
                          "rounded-btn border px-3 py-2.5 text-sm font-medium transition-colors",
                          field.value === a ? "border-primary bg-primary-soft text-primary" : "border-border hover:bg-accent/50",
                        )}
                      >
                        {a === "all" ? t("notifications.allCustomers") : t("notifications.oneCustomer")}
                      </button>
                    ))}
                  </div>
                )}
              />
            </FormField>
            {audience === "one" && (
              <FormField label={t("notifications.customerId")} htmlFor="push-customer" error={e.customerId} required>
                <CustomerSearch
                  value={customer}
                  invalid={!!e.customerId}
                  onChange={(c) => {
                    setCustomer(c);
                    form.setValue("customerId", c?.id ?? "", { shouldValidate: !!c });
                  }}
                />
              </FormField>
            )}
            <FormGrid>
              <FormField label={t("notifications.titleEn")} htmlFor="push-tEn" error={e.titleEn} required>
                <Input id="push-tEn" {...form.register("titleEn")} aria-invalid={!!e.titleEn} />
              </FormField>
              <FormField label={t("notifications.titleAr")} htmlFor="push-tAr" error={e.titleAr} required>
                <Input id="push-tAr" dir="rtl" {...form.register("titleAr")} aria-invalid={!!e.titleAr} />
              </FormField>
              <FormField label={t("notifications.bodyEn")} htmlFor="push-bEn" error={e.bodyEn} required>
                <Textarea id="push-bEn" rows={3} {...form.register("bodyEn")} aria-invalid={!!e.bodyEn} />
              </FormField>
              <FormField label={t("notifications.bodyAr")} htmlFor="push-bAr" error={e.bodyAr} required>
                <Textarea id="push-bAr" dir="rtl" rows={3} {...form.register("bodyAr")} aria-invalid={!!e.bodyAr} />
              </FormField>
            </FormGrid>
            <FormField label={t("notifications.image")} hint={t("common.optional")}>
              <Controller
                control={form.control}
                name="imageUrl"
                render={({ field }) => (
                  <ImageUploader value={field.value} onChange={field.onChange} folder="notifications" aspect="aspect-[2/1]" className="max-w-xs" />
                )}
              />
            </FormField>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" loading={send.isPending}>
              <Send /> {t("common.send")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- page
export function NotificationsView() {
  const { t, pick } = useT();
  const f = useFormat();
  const can = usePermission();
  const list = useListParams();
  const [tab, setTab] = useState<"all" | "unread" | "read">("all");
  const [pushOpen, setPushOpen] = useState(false);
  const params = { ...list.query, unread: tab === "all" ? undefined : tab === "unread" ? "true" : "false" };
  const query = useQuery({ queryKey: ["notifications", "list", params], queryFn: () => notificationsService.list(params), placeholderData: keepPreviousData });
  const unread = useQuery({ queryKey: ["notifications", "unread-count"], queryFn: notificationsService.unreadCount });
  const markOne = useApiMutation((id: string) => notificationsService.markRead(id), { invalidate: [["notifications"]] });
  const markAll = useApiMutation(() => notificationsService.markAllRead(), {
    success: (r) => t("notifications.markedAll", { count: r.updated }),
    invalidate: [["notifications"]],
  });
  const unreadCount = unread.data?.count ?? 0;

  const columns = useMemo<ColumnDef<AppNotification, unknown>[]>(
    () => [
      {
        id: "notification",
        header: t("notifications.title"),
        cell: ({ row }) => {
          const n = row.original;
          const conf = TYPE_ICON[n.type] ?? TYPE_ICON.SYSTEM;
          const Icon = conf.icon;
          const href = linkFor(n);
          const body = (
            <div className="flex min-w-[260px] items-start gap-3">
              <span className={cn("mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full", conf.className)}>
                <Icon className="h-4 w-4" />
              </span>
              <div className="min-w-0 space-y-0.5">
                <p className={cn("flex items-center gap-2", !n.readAt && "font-semibold")}>
                  {!n.readAt && <span className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-label={t("notifications.unread")} />}
                  {pick(n, "title")}
                </p>
                <p className="line-clamp-2 text-sm text-muted-foreground">{pick(n, "body")}</p>
              </div>
            </div>
          );
          return href ? (
            <Link href={href} className="block hover:[&_p:first-child]:text-primary" onClick={() => !n.readAt && markOne.mutate(n.id)}>
              {body}
            </Link>
          ) : (
            body
          );
        },
      },
      { accessorKey: "type", header: t("common.type"), cell: ({ row }) => <Badge variant="muted">{t(`notificationType.${row.original.type}`)}</Badge> },
      {
        accessorKey: "createdAt",
        header: t("common.date"),
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-sm" title={f.dateTime(row.original.createdAt)}>
            {f.relative(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: "actions",
        header: "",
        enableHiding: false,
        cell: ({ row }) =>
          !row.original.readAt ? (
            <Button variant="ghost" size="sm" onClick={() => markOne.mutate(row.original.id)} disabled={markOne.isPending}>
              <Check /> <span className="hidden sm:inline">{t("notifications.markRead")}</span>
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground">{t("notifications.read")}</span>
          ),
      },
    ],
    [t, f, pick, markOne],
  );

  return (
    <>
      <PageHeader
        title={t("notifications.title")}
        description={t("notifications.subtitle")}
        actions={
          <>
            <Button variant="outline" onClick={() => markAll.mutate(undefined)} disabled={!unreadCount} loading={markAll.isPending}>
              <CheckCheck /> {t("topbar.markAllRead")}
            </Button>
            {can("notifications:create") && (
              <Button onClick={() => setPushOpen(true)}>
                <Megaphone /> {t("notifications.sendPush")}
              </Button>
            )}
          </>
        }
      />
      <Tabs
        value={tab}
        onValueChange={(v) => {
          setTab(v as typeof tab);
          list.setPage(1);
        }}
        className="mb-4"
      >
        <TabsList>
          <TabsTrigger value="all">{t("common.all")}</TabsTrigger>
          <TabsTrigger value="unread">
            {t("notifications.unread")}
            {unreadCount > 0 && <Badge className="px-1.5 py-0 text-[10px]">{unreadCount}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="read">{t("notifications.read")}</TabsTrigger>
        </TabsList>
      </Tabs>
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
        activeFilterCount={list.activeFilterCount}
        onResetFilters={list.resetFilters}
        emptyTitle={tab === "unread" ? t("topbar.noNotifications") : undefined}
        filters={
          <FilterSelect
            label={t("common.type")}
            value={list.filters.type}
            onChange={(v) => list.setFilter("type", v)}
            options={TYPES.map((ty) => ({ value: ty, label: t(`notificationType.${ty}`) }))}
          />
        }
      />
      <PushDialog open={pushOpen} onOpenChange={setPushOpen} />
    </>
  );
}
