"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { ColumnDef } from "@tanstack/react-table";
import { CheckCircle2, FlaskConical, History, MoreHorizontal, Pencil, Plus, TicketPercent, Trash2, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { fromDateInput, toDateTimeInput, useFormat } from "@/lib/format";
import { useListParams } from "@/hooks/use-list-params";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { couponsService, type CouponInput, type CouponPreview } from "@/services/sales.service";
import { couponPreviewSchema, couponSchema, type CouponPreviewValues, type CouponValues } from "@/schemas/coupons.schema";
import type { Coupon, CouponUsage } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Badge, Switch } from "@/components/ui/primitives";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menus";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable, FilterSelect } from "@/components/shared/data-table";
import { StatusBadge } from "@/components/shared/status-badge";
import { MoneyText } from "@/components/shared/money";
import { FormField, FormGrid, SwitchField } from "@/components/shared/form";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { BASE_CURRENCY } from "@/lib/currency";

type CouponState = "active" | "scheduled" | "expired" | "inactive" | "exhausted";
type CouponRow = Coupon & { state?: CouponState; _count?: { usages?: number } };

const STATE_VARIANT: Record<CouponState, "success" | "info" | "muted" | "outline" | "warning"> = {
  active: "success",
  scheduled: "info",
  expired: "muted",
  inactive: "outline",
  exhausted: "warning",
};

function CouponStateBadge({ state }: { state?: CouponState }) {
  const { t } = useT();
  if (!state) return null;
  return <Badge variant={STATE_VARIANT[state]}>{t(`coupons.states.${state}`)}</Badge>;
}

function DiscountText({ c }: { c: Pick<Coupon, "discountType" | "discountValue" | "maxDiscount"> }) {
  const { t } = useT();
  const f = useFormat();
  return (
    <div>
      <span className="font-semibold">{c.discountType === "PERCENTAGE" ? f.percent(c.discountValue, 2) : <MoneyText value={c.discountValue} />}</span>
      {c.discountType === "PERCENTAGE" && c.maxDiscount && (
        <span className="block text-xs text-muted-foreground">
          {t("coupons.upTo")} <MoneyText value={c.maxDiscount} />
        </span>
      )}
    </div>
  );
}

function defaults(c?: Coupon | null): CouponValues {
  const now = new Date();
  const inMonth = new Date(now.getTime() + 30 * 86_400_000);
  return {
    code: c?.code ?? "",
    descriptionEn: c?.descriptionEn ?? "",
    descriptionAr: c?.descriptionAr ?? "",
    discountType: c?.discountType ?? "PERCENTAGE",
    discountValue: c ? String(Number(c.discountValue)) : "",
    minOrderAmount: c ? String(Number(c.minOrderAmount)) : "",
    maxDiscount: c?.maxDiscount ? String(Number(c.maxDiscount)) : "",
    usageLimit: c?.usageLimit ? String(c.usageLimit) : "",
    perCustomerLimit: c ? (c.perCustomerLimit ? String(c.perCustomerLimit) : "") : "1",
    startDate: toDateTimeInput(c?.startDate ?? now),
    endDate: toDateTimeInput(c?.endDate ?? inMonth),
    isActive: c?.isActive ?? true,
  };
}

function CouponDialog({ open, onOpenChange, coupon }: { open: boolean; onOpenChange: (o: boolean) => void; coupon?: Coupon | null }) {
  const { t } = useT();
  const form = useForm<CouponValues>({ resolver: zodResolver(couponSchema), defaultValues: defaults() });
  useEffect(() => {
    if (open) form.reset(defaults(coupon));
  }, [open, coupon, form]);
  const type = useWatch({ control: form.control, name: "discountType" });

  const save = useApiMutation(
    (v: CouponValues) => {
      const body: CouponInput = {
        code: v.code,
        descriptionEn: v.descriptionEn || undefined,
        descriptionAr: v.descriptionAr || undefined,
        discountType: v.discountType,
        discountValue: v.discountValue,
        minOrderAmount: v.minOrderAmount || "0",
        maxDiscount: v.discountType === "PERCENTAGE" && v.maxDiscount ? v.maxDiscount : null,
        usageLimit: v.usageLimit ? Number(v.usageLimit) : null,
        perCustomerLimit: v.perCustomerLimit ? Number(v.perCustomerLimit) : null,
        startDate: fromDateInput(v.startDate)!,
        endDate: fromDateInput(v.endDate)!,
        isActive: v.isActive,
      };
      return coupon ? couponsService.update(coupon.id, body) : couponsService.create(body);
    },
    { success: coupon ? t("common.saved") : t("common.created"), invalidate: [["coupons"]], onSuccess: () => onOpenChange(false) },
  );
  const e = form.formState.errors;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{coupon ? t("coupons.edit") : t("coupons.new")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <FormGrid>
              <FormField label={t("coupons.code")} htmlFor="c-code" error={e.code} required hint={coupon && coupon.usedCount > 0 ? t("coupons.codeLocked") : undefined}>
                <Input
                  id="c-code"
                  dir="ltr"
                  className="font-mono uppercase"
                  placeholder="TAWREED20"
                  readOnly={!!coupon && coupon.usedCount > 0}
                  {...form.register("code")}
                  aria-invalid={!!e.code}
                />
              </FormField>
              <FormField label={t("coupons.discountType")} htmlFor="c-type">
                <NativeSelect id="c-type" {...form.register("discountType")}>
                  <option value="PERCENTAGE">{t("coupons.percentage")}</option>
                  <option value="FIXED">{t("coupons.fixed")}</option>
                </NativeSelect>
              </FormField>
              <FormField label={`${t("coupons.discountValue")} ${type === "PERCENTAGE" ? "(%)" : `(${BASE_CURRENCY})`}`} htmlFor="c-value" error={e.discountValue} required>
                <Input id="c-value" dir="ltr" inputMode="decimal" {...form.register("discountValue")} aria-invalid={!!e.discountValue} />
              </FormField>
              {type === "PERCENTAGE" ? (
                <FormField label={t("coupons.maxDiscount")} htmlFor="c-max" error={e.maxDiscount} hint={t("common.optional")}>
                  <Input id="c-max" dir="ltr" inputMode="decimal" {...form.register("maxDiscount")} />
                </FormField>
              ) : (
                <div className="hidden sm:block" />
              )}
              <FormField label={t("coupons.minOrderAmount")} htmlFor="c-min" error={e.minOrderAmount} hint={t("common.optional")}>
                <Input id="c-min" dir="ltr" inputMode="decimal" placeholder="0" {...form.register("minOrderAmount")} />
              </FormField>
              <div className="hidden sm:block" />
              <FormField label={t("coupons.usageLimit")} htmlFor="c-limit" error={e.usageLimit} hint={t("coupons.blankUnlimited")}>
                <Input id="c-limit" dir="ltr" inputMode="numeric" {...form.register("usageLimit")} />
              </FormField>
              <FormField label={t("coupons.perCustomerLimit")} htmlFor="c-per" error={e.perCustomerLimit} hint={t("coupons.blankUnlimited")}>
                <Input id="c-per" dir="ltr" inputMode="numeric" {...form.register("perCustomerLimit")} />
              </FormField>
              <FormField label={t("coupons.startDate")} htmlFor="c-start" error={e.startDate} required>
                <Input id="c-start" type="datetime-local" {...form.register("startDate")} aria-invalid={!!e.startDate} />
              </FormField>
              <FormField label={t("coupons.endDate")} htmlFor="c-end" error={e.endDate} required>
                <Input id="c-end" type="datetime-local" {...form.register("endDate")} aria-invalid={!!e.endDate} />
              </FormField>
              <FormField label={t("common.descriptionEn")} htmlFor="c-dEn" error={e.descriptionEn}>
                <Textarea id="c-dEn" rows={2} {...form.register("descriptionEn")} />
              </FormField>
              <FormField label={t("common.descriptionAr")} htmlFor="c-dAr" error={e.descriptionAr}>
                <Textarea id="c-dAr" dir="rtl" rows={2} {...form.register("descriptionAr")} />
              </FormField>
            </FormGrid>
            <SwitchField control={form.control} name="isActive" label={t("common.active")} />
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

function UsagesDialog({ coupon, onOpenChange }: { coupon: Coupon | null; onOpenChange: (o: boolean) => void }) {
  const { t } = useT();
  const f = useFormat();
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  useEffect(() => setPage(1), [coupon?.id]);
  const query = useQuery({
    queryKey: ["coupons", coupon?.id, "usages", page, limit],
    queryFn: () => couponsService.usages(coupon!.id, { page, limit }),
    enabled: !!coupon,
    placeholderData: keepPreviousData,
  });
  const columns = useMemo<ColumnDef<CouponUsage, unknown>[]>(
    () => [
      { accessorKey: "usedAt", header: t("common.date"), cell: ({ row }) => <span className="whitespace-nowrap">{f.dateTime(row.original.usedAt)}</span> },
      {
        id: "customer",
        header: t("common.customer"),
        cell: ({ row }) =>
          row.original.customer ? (
            <Link href={`/customers/${row.original.customer.id}`} className="hover:text-primary">
              <span className="font-medium">{row.original.customer.fullName}</span>
              <span className="block text-xs text-muted-foreground" dir="ltr">
                {row.original.customer.email}
              </span>
            </Link>
          ) : (
            "—"
          ),
      },
      {
        id: "order",
        header: t("orders.orderNumber"),
        cell: ({ row }) =>
          row.original.order ? (
            <Link href={`/orders/${row.original.order.id}`} className="font-mono text-primary hover:underline" dir="ltr">
              {row.original.order.orderNumber}
            </Link>
          ) : (
            "—"
          ),
      },
      { id: "total", header: t("orders.total"), cell: ({ row }) => <MoneyText value={row.original.order?.totalAmount} /> },
      { accessorKey: "discountAmount", header: t("orders.discount"), cell: ({ row }) => <MoneyText value={row.original.discountAmount} className="font-medium text-primary" /> },
      { id: "status", header: t("common.status"), cell: ({ row }) => <StatusBadge status={row.original.order?.status} /> },
    ],
    [t, f],
  );
  return (
    <Dialog open={!!coupon} onOpenChange={onOpenChange}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>
            {t("coupons.usages")} · <span className="font-mono">{coupon?.code}</span>
          </DialogTitle>
          <DialogDescription>
            {coupon ? t("coupons.usedOf", { used: coupon.usedCount, limit: coupon.usageLimit ?? "∞" }) : null}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <DataTable
            bare
            columns={columns}
            data={query.data?.data}
            meta={query.data?.meta}
            isLoading={query.isLoading}
            isError={query.isError}
            error={query.error}
            onRetry={() => query.refetch()}
            page={page}
            onPageChange={setPage}
            limit={limit}
            onLimitChange={(l) => {
              setLimit(l);
              setPage(1);
            }}
            emptyTitle={t("coupons.noUsages")}
          />
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function PreviewDialog({ open, onOpenChange, initialCode }: { open: boolean; onOpenChange: (o: boolean) => void; initialCode?: string }) {
  const { t } = useT();
  const [result, setResult] = useState<CouponPreview | null>(null);
  const form = useForm<CouponPreviewValues>({ resolver: zodResolver(couponPreviewSchema), defaultValues: { code: "", subtotal: "" } });
  useEffect(() => {
    if (open) {
      form.reset({ code: initialCode ?? "", subtotal: "" });
      setResult(null);
    }
  }, [open, initialCode, form]);
  const run = useApiMutation((v: CouponPreviewValues) => couponsService.preview({ code: v.code.toUpperCase(), subtotal: v.subtotal }), {
    onSuccess: (r) => setResult(r),
  });
  const e = form.formState.errors;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{t("coupons.preview")}</DialogTitle>
          <DialogDescription>{t("coupons.previewHint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((v) => run.mutate(v))} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <FormGrid>
              <FormField label={t("coupons.code")} htmlFor="pv-code" error={e.code} required>
                <Input id="pv-code" dir="ltr" className="font-mono uppercase" {...form.register("code")} />
              </FormField>
              <FormField label={t("orders.subtotal")} htmlFor="pv-sub" error={e.subtotal} required>
                <Input id="pv-sub" dir="ltr" inputMode="decimal" placeholder="250.00" {...form.register("subtotal")} />
              </FormField>
            </FormGrid>
            {result && (
              <div
                role="status"
                className={cn("space-y-2 rounded-btn border p-4 text-sm", result.valid ? "border-success/40 bg-success-soft" : "border-destructive/40 bg-destructive-soft")}
              >
                <p className={cn("flex items-center gap-2 font-semibold", result.valid ? "text-success" : "text-destructive")}>
                  {result.valid ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
                  {result.valid ? t("coupons.validResult") : result.reason ? t(`coupons.reasons.${result.reason}`) : t("coupons.invalidResult")}
                </p>
                {!result.valid && result.message && <p className="text-muted-foreground">{result.message}</p>}
                <dl className="grid grid-cols-2 gap-y-1">
                  <dt className="text-muted-foreground">{t("orders.subtotal")}</dt>
                  <dd className="text-end">
                    <MoneyText value={result.subtotal} />
                  </dd>
                  <dt className="text-muted-foreground">{t("orders.discount")}</dt>
                  <dd className="text-end">
                    <MoneyText value={result.discountAmount} className="text-primary" />
                  </dd>
                  <dt className="font-medium">{t("coupons.afterDiscount")}</dt>
                  <dd className="text-end font-semibold">
                    <MoneyText value={result.totalAfterDiscount} />
                  </dd>
                </dl>
              </div>
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.close")}
            </Button>
            <Button type="submit" loading={run.isPending}>
              <FlaskConical /> {t("coupons.check")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CouponsView() {
  const { t } = useT();
  const f = useFormat();
  const can = usePermission();
  const list = useListParams();
  const query = useQuery({ queryKey: ["coupons", list.query], queryFn: () => couponsService.list(list.query), placeholderData: keepPreviousData });
  const [dialog, setDialog] = useState<{ open: boolean; coupon?: Coupon | null }>({ open: false });
  const [usages, setUsages] = useState<Coupon | null>(null);
  const [preview, setPreview] = useState<{ open: boolean; code?: string }>({ open: false });
  const confirm = useConfirm();
  const remove = useApiMutation((id: string) => couponsService.remove(id), { success: t("common.deleted"), invalidate: [["coupons"]] });
  const toggle = useApiMutation((v: { id: string; isActive: boolean }) => couponsService.update(v.id, { isActive: v.isActive }), {
    success: (c) => (c.isActive ? t("coupons.activated") : t("coupons.deactivated")),
    invalidate: [["coupons"]],
  });

  const columns = useMemo<ColumnDef<CouponRow, unknown>[]>(
    () => [
      {
        accessorKey: "code",
        header: t("coupons.code"),
        cell: ({ row }) => (
          <div className="min-w-[140px]">
            <span className="inline-flex items-center gap-1.5 rounded-btn border border-dashed border-primary/50 bg-primary-soft px-2 py-0.5 font-mono text-sm font-semibold text-primary" dir="ltr">
              <TicketPercent className="h-3.5 w-3.5" />
              {row.original.code}
            </span>
            {(row.original.descriptionEn || row.original.descriptionAr) && (
              <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">{row.original.descriptionEn || row.original.descriptionAr}</p>
            )}
          </div>
        ),
      },
      { id: "discount", header: t("coupons.discountValue"), enableSorting: false, cell: ({ row }) => <DiscountText c={row.original} /> },
      { id: "min", header: t("coupons.minOrderAmount"), enableSorting: false, cell: ({ row }) => <MoneyText value={row.original.minOrderAmount} /> },
      {
        accessorKey: "usedCount",
        header: t("coupons.usage"),
        cell: ({ row }) => {
          const c = row.original;
          const pct = c.usageLimit ? Math.min(100, (c.usedCount / c.usageLimit) * 100) : 0;
          return (
            <div className="min-w-[110px] space-y-1">
              <p className="text-sm tabular">
                <span className="font-medium">{c.usedCount}</span>
                <span className="text-muted-foreground"> / {c.usageLimit ?? t("coupons.unlimited")}</span>
              </p>
              {c.usageLimit ? (
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                </div>
              ) : null}
              <p className="text-xs text-muted-foreground">
                {t("coupons.perCustomerShort")}: {c.perCustomerLimit ?? t("coupons.unlimited")}
              </p>
            </div>
          );
        },
      },
      {
        accessorKey: "endDate",
        header: t("coupons.validity"),
        cell: ({ row }) => (
          <div className="whitespace-nowrap text-sm">
            <p>{f.date(row.original.startDate)}</p>
            <p className="text-xs text-muted-foreground">→ {f.date(row.original.endDate)}</p>
          </div>
        ),
      },
      { id: "state", header: t("common.status"), enableSorting: false, cell: ({ row }) => <CouponStateBadge state={row.original.state} /> },
      {
        id: "active",
        header: t("common.active"),
        enableSorting: false,
        cell: ({ row }) => (
          <Switch
            checked={row.original.isActive}
            disabled={!can("coupons:update") || toggle.isPending}
            onCheckedChange={(v) => toggle.mutate({ id: row.original.id, isActive: v })}
            onClick={(e) => e.stopPropagation()}
            aria-label={row.original.isActive ? t("common.active") : t("common.inactive")}
          />
        ),
      },
      {
        id: "actions",
        header: "",
        enableHiding: false,
        cell: ({ row }) => (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={t("common.actions")}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setUsages(row.original)}>
                <History /> {t("coupons.usages")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setPreview({ open: true, code: row.original.code })}>
                <FlaskConical /> {t("coupons.preview")}
              </DropdownMenuItem>
              {can("coupons:update") && (
                <DropdownMenuItem onSelect={() => setDialog({ open: true, coupon: row.original })}>
                  <Pencil /> {t("common.edit")}
                </DropdownMenuItem>
              )}
              {can("coupons:delete") && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    destructive
                    onSelect={() =>
                      confirm.ask({
                        description: row.original.usedCount > 0 ? t("coupons.deleteUsedConfirm") : t("common.cannotUndo"),
                        confirmLabel: t("common.delete"),
                        action: () => remove.mutateAsync(row.original.id),
                      })
                    }
                  >
                    <Trash2 /> {t("common.delete")}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      },
    ],
    [t, f, can, confirm, remove, toggle],
  );

  return (
    <>
      <PageHeader
        title={t("coupons.title")}
        description={t("coupons.subtitle")}
        actions={
          <>
            <Button variant="outline" onClick={() => setPreview({ open: true })}>
              <FlaskConical /> {t("coupons.preview")}
            </Button>
            {can("coupons:create") && (
              <Button onClick={() => setDialog({ open: true, coupon: null })}>
                <Plus /> {t("coupons.new")}
              </Button>
            )}
          </>
        }
      />
      <DataTable
        columns={columns}
        data={query.data?.data as CouponRow[] | undefined}
        meta={query.data?.meta}
        isLoading={query.isLoading}
        isError={query.isError}
        error={query.error}
        onRetry={() => query.refetch()}
        page={list.page}
        onPageChange={list.setPage}
        limit={list.limit}
        onLimitChange={list.setLimit}
        sorting={list.sorting}
        onSortingChange={list.setSorting}
        search={list.search}
        onSearchChange={list.setSearch}
        searchPlaceholder={t("coupons.searchPlaceholder")}
        activeFilterCount={list.activeFilterCount}
        onResetFilters={list.resetFilters}
        onRowClick={(c) => setUsages(c)}
        emptyAction={
          can("coupons:create") && (
            <Button onClick={() => setDialog({ open: true, coupon: null })}>
              <Plus /> {t("coupons.new")}
            </Button>
          )
        }
        filters={
          <>
            <FilterSelect
              label={t("coupons.stateFilter")}
              value={list.filters.state}
              onChange={(v) => list.setFilter("state", v)}
              options={(["active", "scheduled", "expired"] as const).map((s) => ({ value: s, label: t(`coupons.states.${s}`) }))}
            />
            <FilterSelect
              label={t("common.active")}
              value={list.filters.isActive}
              onChange={(v) => list.setFilter("isActive", v)}
              options={[
                { value: "true", label: t("common.active") },
                { value: "false", label: t("common.inactive") },
              ]}
            />
          </>
        }
      />
      <CouponDialog open={dialog.open} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} coupon={dialog.coupon} />
      <UsagesDialog coupon={usages} onOpenChange={(o) => !o && setUsages(null)} />
      <PreviewDialog open={preview.open} initialCode={preview.code} onOpenChange={(open) => setPreview((p) => ({ ...p, open }))} />
      {confirm.dialog}
    </>
  );
}
