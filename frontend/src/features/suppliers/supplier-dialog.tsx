"use client";

import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useT } from "@/lib/i18n";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { suppliersService, type SupplierInput } from "@/services/purchasing.service";
import { supplierSchema, type SupplierValues } from "@/schemas/purchasing.schema";
import type { Supplier } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField, FormGrid, SwitchField } from "@/components/shared/form";

const blank = (v?: string | null) => v ?? "";
const opt = (v?: string) => (v && v.trim() ? v.trim() : undefined);

export function SupplierDialog({
  open,
  onOpenChange,
  supplier,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  supplier?: Supplier | null;
  onSaved?: (s: Supplier) => void;
}) {
  const { t } = useT();
  const form = useForm<SupplierValues>({ resolver: zodResolver(supplierSchema) });

  useEffect(() => {
    if (open)
      form.reset({
        name: blank(supplier?.name),
        companyName: blank(supplier?.companyName),
        contactPerson: blank(supplier?.contactPerson),
        phone: blank(supplier?.phone),
        email: blank(supplier?.email),
        address: blank(supplier?.address),
        city: blank(supplier?.city),
        country: blank(supplier?.country),
        taxNumber: blank(supplier?.taxNumber),
        notes: blank(supplier?.notes),
        isActive: supplier?.isActive ?? true,
      });
  }, [open, supplier, form]);

  const save = useApiMutation(
    (v: SupplierValues) => {
      const body: SupplierInput = {
        name: v.name.trim(),
        companyName: opt(v.companyName),
        contactPerson: opt(v.contactPerson),
        phone: opt(v.phone),
        email: opt(v.email),
        address: opt(v.address),
        city: opt(v.city),
        country: opt(v.country),
        taxNumber: opt(v.taxNumber),
        notes: opt(v.notes),
        isActive: v.isActive,
      };
      return supplier ? suppliersService.update(supplier.id, body) : suppliersService.create(body);
    },
    {
      success: supplier ? t("common.saved") : t("common.created"),
      invalidate: [["suppliers"]],
      onSuccess: (s) => {
        onOpenChange(false);
        onSaved?.(s);
      },
    },
  );
  const e = form.formState.errors;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{supplier ? t("suppliers.edit") : t("suppliers.new")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="contents" noValidate>
          <DialogBody className="space-y-4">
            <FormGrid>
              <FormField label={t("common.name")} htmlFor="s-name" error={e.name} required>
                <Input id="s-name" {...form.register("name")} aria-invalid={!!e.name} />
              </FormField>
              <FormField label={t("suppliers.companyName")} htmlFor="s-company" error={e.companyName}>
                <Input id="s-company" {...form.register("companyName")} />
              </FormField>
              <FormField label={t("suppliers.contactPerson")} htmlFor="s-contact" error={e.contactPerson}>
                <Input id="s-contact" {...form.register("contactPerson")} />
              </FormField>
              <FormField label={t("common.phone")} htmlFor="s-phone" error={e.phone}>
                <Input id="s-phone" dir="ltr" type="tel" {...form.register("phone")} />
              </FormField>
              <FormField label={t("common.email")} htmlFor="s-email" error={e.email}>
                <Input id="s-email" dir="ltr" type="email" {...form.register("email")} aria-invalid={!!e.email} />
              </FormField>
              <FormField label={t("suppliers.taxNumber")} htmlFor="s-tax" error={e.taxNumber}>
                <Input id="s-tax" dir="ltr" {...form.register("taxNumber")} />
              </FormField>
              <FormField label={t("common.city")} htmlFor="s-city" error={e.city}>
                <Input id="s-city" {...form.register("city")} />
              </FormField>
              <FormField label={t("common.country")} htmlFor="s-country" error={e.country}>
                <Input id="s-country" {...form.register("country")} />
              </FormField>
            </FormGrid>
            <FormField label={t("common.address")} htmlFor="s-address" error={e.address}>
              <Input id="s-address" {...form.register("address")} />
            </FormField>
            <FormField label={t("common.notes")} htmlFor="s-notes" error={e.notes}>
              <Textarea id="s-notes" rows={3} {...form.register("notes")} />
            </FormField>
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
