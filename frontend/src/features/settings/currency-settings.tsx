"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Coins } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { BASE_CURRENCY, formatRate, isValidRate } from "@/lib/currency";
import { usePermission } from "@/hooks/use-permission";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { currencyService } from "@/services/currency.service";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FormField, FormGrid, FormSection } from "@/components/shared/form";
import { CardSkeleton, ErrorState } from "@/components/shared/states";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { Callout, CURRENCY_QUERY_KEY, CurrencyBadge, RateLine, useExchangeRate } from "@/features/currency/currency-ui";

/** Settings → Currency: fixed base currency (YER), SAR input currency, and the SAR→YER exchange rate. */
export function CurrencySettings() {
  const { t } = useT();
  const f = useFormat();
  const can = usePermission();
  const canView = can("currency:view");
  const canUpdate = can("currency:update");
  const current = useExchangeRate();
  const history = useQuery({ queryKey: [...CURRENCY_QUERY_KEY, "history"], queryFn: () => currencyService.history(20), enabled: canView });
  const confirm = useConfirm();

  const schema = useMemo(
    () =>
      z.object({
        rate: z
          .string()
          .trim()
          .refine((v) => isValidRate(v), t("currency.invalidRate"))
          .refine((v) => !current.rate || formatRate(v) !== formatRate(current.rate), t("currency.sameRate")),
        note: z.string().trim().max(200),
      }),
    [t, current.rate],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { rate: "", note: "" } });

  const save = useApiMutation((v: Values) => currencyService.setRate({ rate: v.rate.trim(), note: v.note || undefined }), {
    success: (row) => t("currency.saved", { count: row.productsRecalculated }),
    // SAR product prices changed: refresh everything that shows them.
    invalidate: [[...CURRENCY_QUERY_KEY], ["products"], ["product"], ["inventory"]],
    onSuccess: () => form.reset({ rate: "", note: "" }),
  });

  const submit = form.handleSubmit((v) =>
    confirm.ask({
      title: t("currency.confirmTitle"),
      description: t("currency.confirmBody", { from: current.rate ? formatRate(current.rate) : "—", to: formatRate(v.rate.trim()) }),
      confirmLabel: t("currency.save"),
      destructive: false,
      action: () => save.mutateAsync(v),
    }),
  );

  if (current.isLoading) return <CardSkeleton rows={5} />;
  if (current.isError) {
    return (
      <Card>
        <ErrorState error={current.error} onRetry={() => current.refetch()} />
      </Card>
    );
  }
  const e = form.formState.errors;

  return (
    <div className="space-y-4">
      <FormSection title={t("currency.title")} description={t("currency.hint")}>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5 rounded-btn border border-border p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("currency.baseCurrency")}</p>
            <p className="flex items-center gap-2 font-semibold">
              <CurrencyBadge currency={BASE_CURRENCY} /> {t("currency.name.YER")}
            </p>
            <p className="text-xs text-muted-foreground">{t("currency.baseCurrencyFixed")}</p>
          </div>
          <div className="space-y-1.5 rounded-btn border border-border p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("currency.inputCurrency")}</p>
            <p className="flex items-center gap-2 font-semibold">
              <CurrencyBadge currency="SAR" /> {t("currency.name.SAR")}
            </p>
            <p className="text-xs text-muted-foreground">{t("currency.inputCurrencyHint")}</p>
          </div>
        </div>

        <div className="space-y-1 rounded-btn bg-muted/60 px-4 py-3">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("currency.currentRate")}</p>
          {current.rate ? (
            <p className="flex items-center gap-2 text-base">
              <Coins className="h-4 w-4 text-primary" aria-hidden />
              <RateLine rate={current.rate} updatedAt={current.updatedAt} updatedBy={current.updatedBy} />
            </p>
          ) : (
            <Callout title={t("currency.noRate")}>{t("currency.noRateHint")}</Callout>
          )}
        </div>

        {canUpdate ? (
          <form onSubmit={submit} className="space-y-4" noValidate>
            <FormGrid>
              <FormField label={t("currency.newRate")} htmlFor="cur-rate" error={e.rate} hint={t("currency.rateHint")} required>
                <div className="flex items-center gap-2" dir="ltr">
                  <span className="shrink-0 text-sm text-muted-foreground">1 SAR =</span>
                  <Input id="cur-rate" inputMode="decimal" placeholder={current.rate ? formatRate(current.rate) : "140"} {...form.register("rate")} aria-invalid={!!e.rate} />
                  <span className="shrink-0 text-sm text-muted-foreground">YER</span>
                </div>
              </FormField>
              <FormField label={t("currency.note")} htmlFor="cur-note" error={e.note}>
                <Input id="cur-note" placeholder={t("currency.notePlaceholder")} {...form.register("note")} />
              </FormField>
            </FormGrid>
            <div className="flex justify-end">
              <Button type="submit" loading={save.isPending} disabled={!form.formState.isDirty}>
                {t("currency.save")}
              </Button>
            </div>
          </form>
        ) : (
          <p className="rounded-btn bg-muted px-3 py-2 text-sm text-muted-foreground">{t("currency.readOnly")}</p>
        )}
      </FormSection>

      {canView && (
        <Card>
          <CardHeader>
            <CardTitle>{t("currency.history")}</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {history.isLoading ? (
              <CardSkeleton rows={3} className="border-0 shadow-none" />
            ) : history.isError ? (
              <ErrorState error={history.error} onRetry={() => history.refetch()} />
            ) : !history.data?.length ? (
              <p className="px-5 pb-5 text-sm text-muted-foreground">{t("currency.noHistory")}</p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>{t("currency.colDate")}</TableHead>
                      <TableHead>{t("currency.colRate")}</TableHead>
                      <TableHead>{t("currency.colPrevious")}</TableHead>
                      <TableHead>{t("currency.colProducts")}</TableHead>
                      <TableHead>{t("currency.colBy")}</TableHead>
                      <TableHead>{t("currency.colNote")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {history.data.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell className="whitespace-nowrap">{f.dateTime(r.createdAt)}</TableCell>
                        <TableCell className="font-medium tabular" dir="ltr">
                          {formatRate(r.rate)}
                        </TableCell>
                        <TableCell className="tabular text-muted-foreground" dir="ltr">
                          {r.previousRate ? formatRate(r.previousRate) : "—"}
                        </TableCell>
                        <TableCell className="tabular">{f.number(r.productsRecalculated)}</TableCell>
                        <TableCell>{r.changedBy?.fullName ?? "—"}</TableCell>
                        <TableCell className="max-w-[240px] truncate text-muted-foreground">{r.note ?? "—"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      )}
      {confirm.dialog}
    </div>
  );
}
