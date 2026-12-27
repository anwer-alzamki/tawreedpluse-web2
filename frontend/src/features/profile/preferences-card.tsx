"use client";

import { Languages, Moon, Sun } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { usePreferences, type Locale, type Theme } from "@/store/preferences-store";
import { FormSection } from "@/components/shared/form";

function Choice<V extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: V;
  onChange: (v: V) => void;
  options: { value: V; label: string; icon?: React.ComponentType<{ className?: string }> }[];
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium" id={`pref-${label}`}>
        {label}
      </p>
      <div role="radiogroup" aria-labelledby={`pref-${label}`} className="grid grid-cols-2 gap-2 sm:max-w-sm">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            onClick={() => onChange(o.value)}
            className={cn(
              "flex items-center justify-center gap-2 rounded-btn border border-border px-3 py-2.5 text-sm font-medium transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              value === o.value && "border-primary bg-primary-soft text-primary",
            )}
          >
            {o.icon && <o.icon className="h-4 w-4" aria-hidden />}
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Language + theme for this browser (stored in a cookie by the preferences store). */
export function PreferencesCard({ title, description }: { title?: string; description?: string }) {
  const { t } = useT();
  const locale = usePreferences((s) => s.locale);
  const theme = usePreferences((s) => s.theme);
  const setLocale = usePreferences((s) => s.setLocale);
  const setTheme = usePreferences((s) => s.setTheme);
  return (
    <FormSection title={title ?? t("profile.preferences")} description={description ?? t("profile.preferencesHint")}>
      <Choice<Locale>
        label={t("common.language")}
        value={locale}
        onChange={setLocale}
        options={[
          { value: "en", label: t("common.english"), icon: Languages },
          { value: "ar", label: t("common.arabic"), icon: Languages },
        ]}
      />
      <Choice<Theme>
        label={t("common.theme")}
        value={theme}
        onChange={setTheme}
        options={[
          { value: "light", label: t("common.light"), icon: Sun },
          { value: "dark", label: t("common.dark"), icon: Moon },
        ]}
      />
    </FormSection>
  );
}
