"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { ChevronDown, HelpCircle, Pencil, Plus, Trash2 } from "lucide-react";
import { useT } from "@/lib/i18n";
import { errorMessage } from "@/lib/api-client";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { usePermission } from "@/hooks/use-permission";
import { faqsService } from "@/services/content.service";
import type { Faq } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Card, Skeleton } from "@/components/ui/primitives";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField, FormGrid, SwitchField } from "@/components/shared/form";
import { ActiveBadge } from "@/components/shared/status-badge";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { ReorderButtons, moveItem } from "./pickers";

function useFaqSchema() {
  const { t } = useT();
  return useMemo(() => {
    const req = (max: number) => z.string().trim().min(2, t("errors.tooShort")).max(max);
    return z.object({ questionEn: req(300), questionAr: req(300), answerEn: req(5000), answerAr: req(5000), isActive: z.boolean() });
  }, [t]);
}
type FaqValues = z.infer<ReturnType<typeof useFaqSchema>>;

function FaqDialog({ open, onOpenChange, faq, nextSortOrder }: { open: boolean; onOpenChange: (o: boolean) => void; faq?: Faq | null; nextSortOrder: number }) {
  const { t } = useT();
  const form = useForm<FaqValues>({ resolver: zodResolver(useFaqSchema()) });
  useEffect(() => {
    if (open)
      form.reset({
        questionEn: faq?.questionEn ?? "",
        questionAr: faq?.questionAr ?? "",
        answerEn: faq?.answerEn ?? "",
        answerAr: faq?.answerAr ?? "",
        isActive: faq?.isActive ?? true,
      });
  }, [open, faq, form]);
  const save = useApiMutation(
    (v: FaqValues) => (faq ? faqsService.update(faq.id, v) : faqsService.create({ ...v, sortOrder: nextSortOrder })),
    { success: faq ? t("common.saved") : t("common.created"), invalidate: [["faqs"]], onSuccess: () => onOpenChange(false) },
  );
  const e = form.formState.errors;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{faq ? t("content.editFaq") : t("content.newFaq")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <FormGrid>
              <FormField label={t("content.questionEn")} htmlFor="fq-qEn" error={e.questionEn} required>
                <Input id="fq-qEn" {...form.register("questionEn")} aria-invalid={!!e.questionEn} />
              </FormField>
              <FormField label={t("content.questionAr")} htmlFor="fq-qAr" error={e.questionAr} required>
                <Input id="fq-qAr" dir="rtl" {...form.register("questionAr")} aria-invalid={!!e.questionAr} />
              </FormField>
              <FormField label={t("content.answerEn")} htmlFor="fq-aEn" error={e.answerEn} required>
                <Textarea id="fq-aEn" rows={5} {...form.register("answerEn")} aria-invalid={!!e.answerEn} />
              </FormField>
              <FormField label={t("content.answerAr")} htmlFor="fq-aAr" error={e.answerAr} required>
                <Textarea id="fq-aAr" dir="rtl" rows={5} {...form.register("answerAr")} aria-invalid={!!e.answerAr} />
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

export function FaqsTab() {
  const { t, pick } = useT();
  const can = usePermission();
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["faqs"], queryFn: faqsService.list });
  const [dialog, setDialog] = useState<{ open: boolean; faq?: Faq | null }>({ open: false });
  const [moving, setMoving] = useState(false);
  const confirm = useConfirm();
  const remove = useApiMutation((id: string) => faqsService.remove(id), { success: t("common.deleted"), invalidate: [["faqs"]] });

  const rows = useMemo(() => [...(query.data?.data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder), [query.data]);
  const nextSortOrder = rows.length ? Math.max(...rows.map((r) => r.sortOrder)) + 1 : 0;

  /** FAQs have no bulk reorder endpoint: renumber sortOrder and update only the rows that changed. */
  async function move(index: number, delta: number) {
    const next = moveItem(rows, index, delta);
    const changed = next.map((f, i) => ({ f, i })).filter(({ f, i }) => f.sortOrder !== i);
    setMoving(true);
    try {
      await Promise.all(changed.map(({ f, i }) => faqsService.update(f.id, { sortOrder: i })));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      await qc.invalidateQueries({ queryKey: ["faqs"] });
      setMoving(false);
    }
  }

  return (
    <div className="space-y-4">
      {can("content:create") && (
        <div className="flex justify-end">
          <Button onClick={() => setDialog({ open: true, faq: null })}>
            <Plus /> {t("content.newFaq")}
          </Button>
        </div>
      )}
      {query.isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-14 rounded-card" />
          ))}
        </div>
      ) : query.isError ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState icon={HelpCircle} title={t("content.noFaqs")} />
        </Card>
      ) : (
        <ol className="space-y-2.5">
          {rows.map((faq, i) => (
            <li key={faq.id}>
              <Card className="overflow-hidden">
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-center gap-3 p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                    <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
                    <span className="min-w-0 flex-1 truncate font-medium">{pick(faq, "question")}</span>
                    <ActiveBadge active={faq.isActive} />
                  </summary>
                  <div className="space-y-3 border-t border-border p-4">
                    <p className="whitespace-pre-line text-sm text-muted-foreground">{pick(faq, "answer")}</p>
                    <div className="flex items-center justify-between gap-2">
                      {can("content:update") ? (
                        <ReorderButtons first={i === 0} last={i === rows.length - 1} disabled={moving} onUp={() => void move(i, -1)} onDown={() => void move(i, 1)} />
                      ) : (
                        <span />
                      )}
                      <div className="flex gap-1">
                        {can("content:update") && (
                          <Button variant="outline" size="sm" onClick={() => setDialog({ open: true, faq })}>
                            <Pencil /> {t("common.edit")}
                          </Button>
                        )}
                        {can("content:delete") && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive"
                            onClick={() => confirm.ask({ action: () => remove.mutateAsync(faq.id), confirmLabel: t("common.delete") })}
                          >
                            <Trash2 /> {t("common.delete")}
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                </details>
              </Card>
            </li>
          ))}
        </ol>
      )}
      <FaqDialog open={dialog.open} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} faq={dialog.faq} nextSortOrder={nextSortOrder} />
      {confirm.dialog}
    </div>
  );
}
