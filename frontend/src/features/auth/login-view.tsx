"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { motion } from "framer-motion";
import { Eye, EyeOff, Languages, Lock, Mail, Moon, Sun } from "lucide-react";
import { useT } from "@/lib/i18n";
import { ApiError, errorMessage, refreshSession } from "@/lib/api-client";
import { useAuthStore } from "@/store/auth-store";
import { usePreferences } from "@/store/preferences-store";
import { authService } from "@/services/auth.service";
import { loginSchema, type LoginValues } from "@/schemas/auth.schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/shared/form";
import { Logo, LogoMark } from "@/components/shared/logo";

function safeNext(next: string | null) {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/login")) return "/";
  return next;
}

export function LoginView() {
  const { t, locale } = useT();
  const router = useRouter();
  const params = useSearchParams();
  const setSession = useAuthStore((s) => s.setSession);
  const status = useAuthStore((s) => s.status);
  const theme = usePreferences((s) => s.theme);
  const toggleTheme = usePreferences((s) => s.toggleTheme);
  const toggleLocale = usePreferences((s) => s.toggleLocale);
  const [showPassword, setShowPassword] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const next = safeNext(params.get("next"));

  const form = useForm<LoginValues>({ resolver: zodResolver(loginSchema), defaultValues: { identifier: "", password: "" } });

  // Already signed in (valid refresh cookie)? Skip the form.
  useEffect(() => {
    if (status === "authenticated") {
      router.replace(next);
      return;
    }
    if (status === "idle") {
      useAuthStore.getState().setStatus("loading");
      void refreshSession().then((ok) => {
        if (!ok) useAuthStore.getState().clear();
      });
    }
  }, [status, router, next]);

  async function onSubmit(values: LoginValues) {
    setFormError(null);
    try {
      const res = await authService.login(values.identifier, values.password);
      setSession(res.accessToken, res.user);
      router.replace(next);
    } catch (e) {
      setFormError(e instanceof ApiError && e.status === 401 ? errorMessage(e, t("auth.invalid")) : errorMessage(e));
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      {/* Brand panel */}
      <div className="relative hidden overflow-hidden bg-gradient-to-br from-[#E3F5EE] via-[#B4E4D3] to-[#46B192] lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div className="pointer-events-none absolute -end-24 -top-24 h-96 w-96 rounded-full bg-white/35 blur-3xl" aria-hidden />
        <div className="pointer-events-none absolute -bottom-32 -start-16 h-[28rem] w-[28rem] rounded-full bg-[#147A5D]/25 blur-3xl" aria-hidden />
        <Logo className="relative [&_span]:text-[#1B2D27]" subtitle={t("app.tagline")} />
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }} className="relative max-w-md space-y-4">
          <LogoMark className="h-16 w-16 drop-shadow-lg" />
          <h2 className="font-display text-4xl font-semibold leading-tight text-[#1B2D27]">{t("auth.brandLine")}</h2>
          <p className="text-base leading-relaxed text-[#264238]">{t("auth.brandBody")}</p>
        </motion.div>
        <p className="relative text-xs text-[#264238]">© {new Date().getFullYear()} tawreedpluse.ye</p>
      </div>

      {/* Form panel */}
      <div className="relative flex flex-col bg-background">
        <div className="flex items-center justify-between p-4 sm:p-6">
          <Logo className="lg:invisible" />
          <div className="flex gap-1">
            <Button variant="ghost" size="sm" onClick={toggleLocale} aria-label={t("topbar.switchLanguage")}>
              <Languages /> {locale === "ar" ? "English" : "العربية"}
            </Button>
            <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label={t("topbar.toggleTheme")}>
              {theme === "dark" ? <Sun /> : <Moon />}
            </Button>
          </div>
        </div>
        <div className="flex flex-1 items-center justify-center px-4 pb-16 sm:px-8">
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }} className="w-full max-w-sm">
            <div className="mb-8 space-y-2">
              <h1 className="font-display text-3xl font-semibold tracking-tight">{t("auth.welcome")}</h1>
              <p className="text-sm text-muted-foreground">{t("auth.subtitle")}</p>
            </div>
            <form className="space-y-5" onSubmit={form.handleSubmit(onSubmit)} noValidate>
              <FormField label={t("auth.email")} htmlFor="identifier" error={form.formState.errors.identifier}>
                <div className="relative">
                  <Mail className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <Input
                    id="identifier"
                    type="email"
                    autoComplete="username"
                    dir="ltr"
                    className="h-11 ps-9 text-start"
                    placeholder="admin@tawreedpluse.ye"
                    aria-invalid={!!form.formState.errors.identifier}
                    {...form.register("identifier")}
                  />
                </div>
              </FormField>
              <FormField label={t("auth.password")} htmlFor="password" error={form.formState.errors.password}>
                <div className="relative">
                  <Lock className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <Input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    className="h-11 pe-10 ps-9"
                    aria-invalid={!!form.formState.errors.password}
                    {...form.register("password")}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute end-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-muted-foreground hover:text-foreground"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </FormField>
              {formError && (
                <div role="alert" className="rounded-btn border border-destructive/30 bg-destructive-soft px-3 py-2.5 text-sm text-destructive">
                  {formError}
                </div>
              )}
              <Button type="submit" size="lg" className="w-full" loading={form.formState.isSubmitting}>
                {form.formState.isSubmitting ? t("auth.signingIn") : t("auth.signIn")}
              </Button>
            </form>
          </motion.div>
        </div>
      </div>
    </div>
  );
}
