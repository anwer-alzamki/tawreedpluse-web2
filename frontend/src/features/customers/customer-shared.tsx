"use client";

import { useEffect } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useT } from "@/lib/i18n";
import { initials } from "@/lib/utils";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { customersService } from "@/services/sales.service";
import { customerSchema, type CustomerValues } from "@/schemas/sales.schema";
import type { Customer } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage, Badge } from "@/components/ui/primitives";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField, FormGrid } from "@/components/shared/form";
import { ImageUploader } from "@/components/shared/image-uploader";

const SEGMENT_VARIANT: Record<string, "default" | "info" | "muted" | "warning" | "outline" | "success"> = {
  VIP: "default",
  NEW: "info",
  REGULAR: "muted",
  AT_RISK: "warning",
  INACTIVE: "outline",
};

export function SegmentBadge({ segment }: { segment?: string | null }) {
  const { t } = useT();
  if (!segment) return null;
  return <Badge variant={SEGMENT_VARIANT[segment] ?? "outline"}>{t(`segment.${segment}`)}</Badge>;
}

export function CustomerAvatar({ customer, className }: { customer: Pick<Customer, "fullName" | "avatar">; className?: string }) {
  return (
    <Avatar className={className}>
      {customer.avatar && <AvatarImage src={customer.avatar} alt="" />}
      <AvatarFallback>{initials(customer.fullName)}</AvatarFallback>
    </Avatar>
  );
}

export function CustomerDialog({ open, onOpenChange, customer }: { open: boolean; onOpenChange: (o: boolean) => void; customer: Customer }) {
  const { t } = useT();
  const form = useForm<CustomerValues>({ resolver: zodResolver(customerSchema) });
  useEffect(() => {
    if (open)
      form.reset({
        fullName: customer.fullName,
        email: customer.email,
        phone: customer.phone,
        city: customer.city ?? "",
        avatar: customer.avatar ?? null,
      });
  }, [open, customer, form]);

  const save = useApiMutation(
    (v: CustomerValues) =>
      customersService.update(customer.id, {
        fullName: v.fullName,
        email: v.email,
        phone: v.phone,
        city: v.city ? v.city : null,
        avatar: v.avatar ?? null,
      }),
    { success: t("common.saved"), invalidate: [["customers"], ["orders"]], onSuccess: () => onOpenChange(false) },
  );
  const e = form.formState.errors;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{t("customers.edit")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="contents" noValidate>
          <DialogBody>
            <div className="grid gap-5 sm:grid-cols-[140px_1fr]">
              <Controller
                control={form.control}
                name="avatar"
                render={({ field }) => <ImageUploader value={field.value} onChange={field.onChange} folder="customers" label={t("customers.avatar")} />}
              />
              <div className="space-y-4">
                <FormField label={t("users.fullName")} htmlFor="c-name" error={e.fullName} required>
                  <Input id="c-name" {...form.register("fullName")} aria-invalid={!!e.fullName} />
                </FormField>
                <FormGrid>
                  <FormField label={t("common.email")} htmlFor="c-email" error={e.email} required>
                    <Input id="c-email" type="email" dir="ltr" {...form.register("email")} aria-invalid={!!e.email} />
                  </FormField>
                  <FormField label={t("common.phone")} htmlFor="c-phone" error={e.phone} required>
                    <Input id="c-phone" type="tel" dir="ltr" {...form.register("phone")} aria-invalid={!!e.phone} />
                  </FormField>
                </FormGrid>
                <FormField label={t("common.city")} htmlFor="c-city" error={e.city}>
                  <Input id="c-city" {...form.register("city")} />
                </FormField>
              </div>
            </div>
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
