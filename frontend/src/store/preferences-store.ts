import { create } from "zustand";

export type Locale = "en" | "ar";
export type Theme = "light" | "dark";

export const LOCALE_COOKIE = "shely_locale";
export const THEME_COOKIE = "shely_theme";

function writeCookie(name: string, value: string) {
  try {
    document.cookie = `${name}=${value}; path=/; max-age=31536000; samesite=lax`;
  } catch {
    /* ignore */
  }
}

export function applyLocale(locale: Locale) {
  if (typeof document === "undefined") return;
  document.documentElement.lang = locale;
  document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
}

export function applyTheme(theme: Theme) {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("dark", theme === "dark");
}

interface PreferencesState {
  locale: Locale;
  theme: Theme;
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  hydrate: (locale: Locale, theme: Theme) => void;
}

/**
 * Per-viewer preferences. Persisted in a cookie so the server can render the
 * correct <html lang dir class> on first paint (no RTL/theme flash).
 */
export const usePreferences = create<PreferencesState>((set, get) => ({
  locale: "en",
  theme: "light",
  hydrate: (locale, theme) => set({ locale, theme }),
  setLocale: (locale) => {
    writeCookie(LOCALE_COOKIE, locale);
    applyLocale(locale);
    set({ locale });
  },
  toggleLocale: () => get().setLocale(get().locale === "ar" ? "en" : "ar"),
  setTheme: (theme) => {
    writeCookie(THEME_COOKIE, theme);
    applyTheme(theme);
    set({ theme });
  },
  toggleTheme: () => get().setTheme(get().theme === "dark" ? "light" : "dark"),
}));
