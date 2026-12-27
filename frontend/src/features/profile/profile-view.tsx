"use client";

import { useEffect, useMemo } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { initials } from "@/lib/utils";
import { useApiMutation } from "@/hooks/use-api-mutation";
import { useAuthStore } from "@/store/auth-store";
import { authService } from "@/services/auth.service";
import { PASSWORD_RULE } from "@/schemas/auth.schema";
import type { AdminUser } from "@/types/models";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage, Badge, Card } from "@/components/ui/primitives";
import { FormField, FormGrid, FormSection } from "@/components/shared/form";
import { ImageUploader } from "@/components/shared/image-uploader";
import { PageHeader } from "@/components/shared/page-header";
import { PreferencesCard } from "./preferences-card";

/** Keep roles/permissions from the current session if the profile response omits them. */
function mergeUser(current: AdminUser | null, next: AdminUser): AdminUser {
  return { ...(current ?? next), ...next, roles: next.roles ?? current?.roles ?? [], permissions: next.permissions ?? current?.permissions ?? [] };
}

function ProfileForm({ user }: { user: AdminUser }) {
  const { t } = useT();
  const schema = useMemo(
    () =>
      z.object({
        fullName: z.string().trim().min(2, t("errors.tooShort")).max(120),
        phone: z
          .string()
          .trim()
          .regex(/^\+?[0-9]{8,15}$/, t("profile.invalidPhone"))
          .or(z.literal("")),
        avatar: z.string().nullable(),
      }),
    [t],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({ resolver: zodResolver(schema) });
  useEffect(() => {
    form.reset({ fullName: user.fullName, phone: user.phone ?? "", avatar: user.avatar ?? null });
  }, [user, form]);
  const save = useApiMutation((v: Values) => authService.updateProfile({ fullName: v.fullName, phone: v.phone || null, avatar: v.avatar || null }), {
    success: t("profile.updated"),
    onSuccess: (u) => useAuthStore.getState().setUser(mergeUser(useAuthStore.getState().user, u)),
  });
  const e = form.formState.errors;

  return (
    <FormSection title={t("profile.personal")} description={t("profile.personalHint")}>
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="space-y-4" noValidate>
        <div className="grid gap-5 sm:grid-cols-[140px_1fr]">
          <FormField label={t("profile.avatar")}>
            <Controller
              control={form.control}
              name="avatar"
              render={({ field }) => <ImageUploader value={field.value} onChange={field.onChange} folder="avatars" label={t("profile.avatar")} />}
            />
          </FormField>
          <div className="space-y-4">
            <FormField label={t("users.fullName")} htmlFor="pf-name" error={e.fullName} required>
              <Input id="pf-name" autoComplete="name" {...form.register("fullName")} aria-invalid={!!e.fullName} />
            </FormField>
            <FormGrid>
              <FormField label={t("common.email")} htmlFor="pf-email">
                <Input id="pf-email" dir="ltr" value={user.email} readOnly disabled />
              </FormField>
              <FormField label={t("common.phone")} htmlFor="pf-phone" error={e.phone}>
                <Input id="pf-phone" dir="ltr" type="tel" autoComplete="tel" {...form.register("phone")} aria-invalid={!!e.phone} />
              </FormField>
            </FormGrid>
          </div>
        </div>
        <div className="flex justify-end">
          <Button type="submit" loading={save.isPending} disabled={!form.formState.isDirty}>
            {t("common.save")}
          </Button>
        </div>
      </form>
    </FormSection>
  );
}

export function ChangePasswordForm() {
  const { t } = useT();
  const schema = useMemo(
    () =>
      z
        .object({
          currentPassword: z.string().min(1, t("common.required")),
          newPassword: z.string().regex(PASSWORD_RULE, t("auth.passwordRule")),
          confirmPassword: z.string(),
        })
        .refine((v) => v.newPassword === v.confirmPassword, { path: ["confirmPassword"], message: t("auth.passwordsMismatch") }),
    [t],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { currentPassword: "", newPassword: "", confirmPassword: "" } });
  const save = useApiMutation((v: Values) => authService.changePassword(v.currentPassword, v.newPassword), {
    success: t("auth.passwordChanged"),
    onSuccess: (res) => {
      if (res?.accessToken) useAuthStore.getState().setToken(res.accessToken);
      form.reset({ currentPassword: "", newPassword: "", confirmPassword: "" });
    },
  });
  const e = form.formState.errors;
  return (
    <FormSection title={t("auth.changePassword")} description={t("profile.securityHint")}>
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="space-y-4" noValidate>
        <FormField label={t("auth.currentPassword")} htmlFor="pw-cur" error={e.currentPassword} required>
          <Input id="pw-cur" type="password" autoComplete="current-password" {...form.register("currentPassword")} aria-invalid={!!e.currentPassword} />
        </FormField>
        <FormGrid>
          <FormField label={t("auth.newPassword")} htmlFor="pw-new" error={e.newPassword} hint={t("auth.passwordRule")} required>
            <Input id="pw-new" type="password" autoComplete="new-password" {...form.register("newPassword")} aria-invalid={!!e.newPassword} />
          </FormField>
          <FormField label={t("auth.confirmPassword")} htmlFor="pw-conf" error={e.confirmPassword} required>
            <Input id="pw-conf" type="password" autoComplete="new-password" {...form.register("confirmPassword")} aria-invalid={!!e.confirmPassword} />
          </FormField>
        </FormGrid>
        <div className="flex justify-end">
          <Button type="submit" loading={save.isPending}>
            {t("auth.changePassword")}
          </Button>
        </div>
      </form>
    </FormSection>
  );
}

export function ProfileView() {
  const { t } = useT();
  const f = useFormat();
  const user = useAuthStore((s) => s.user);
  if (!user) return null;
  return (
    <>
      <PageHeader title={t("profile.title")} description={t("profile.subtitle")} />
      <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
        <Card className="h-fit p-5">
          <div className="flex flex-col items-center gap-3 text-center">
            <Avatar className="h-20 w-20">
              {user.avatar && <AvatarImage src={user.avatar} alt="" />}
              <AvatarFallback className="text-lg">{initials(user.fullName)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="truncate text-lg font-semibold">{user.fullName}</p>
              <p className="truncate text-sm text-muted-foreground" dir="ltr">
                {user.email}
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-1.5" aria-label={t("profile.roles")}>
              {user.roles.map((r) => (
                <Badge key={r} variant="default">
                  {r.replace(/_/g, " ")}
                </Badge>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t("profile.memberSince", { date: f.date(user.createdAt) })}</p>
          </div>
        </Card>
        <div className="min-w-0 space-y-4">
          <ProfileForm user={user} />
          <ChangePasswordForm />
          <PreferencesCard />
        </div>
      </div>
    </>
  );
}
