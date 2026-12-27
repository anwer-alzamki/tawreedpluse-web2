"use client";

import { useEffect, useState } from "react";
import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster, toast } from "sonner";
import { ApiError, errorMessage } from "@/lib/api-client";
import { usePreferences, type Locale, type Theme } from "@/store/preferences-store";
import { hydrateUiStore } from "@/store/ui-store";
import { TooltipProvider } from "@/components/ui/primitives";

export function Providers({ children, locale, theme }: { children: React.ReactNode; locale: Locale; theme: Theme }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
          },
        },
        mutationCache: new MutationCache({
          // Every mutation surfaces API errors; pass meta: { silent: true } to opt out.
          onError: (err, _vars, _ctx, mutation) => {
            if (mutation.meta?.silent) return;
            toast.error(errorMessage(err));
          },
        }),
      }),
  );

  // Initialise client stores from the server-rendered cookie values (once).
  const [hydrated] = useState(() => {
    usePreferences.getState().hydrate(locale, theme);
    return true;
  });
  useEffect(() => {
    hydrateUiStore();
  }, []);

  const currentLocale = usePreferences((s) => s.locale);
  const currentTheme = usePreferences((s) => s.theme);

  return (
    <QueryClientProvider client={client}>
      <TooltipProvider delayDuration={200}>
        {hydrated && children}
        <Toaster
          position={currentLocale === "ar" ? "top-left" : "top-right"}
          dir={currentLocale === "ar" ? "rtl" : "ltr"}
          theme={currentTheme}
          richColors
          closeButton
          toastOptions={{ classNames: { toast: "rounded-btn font-sans" } }}
        />
      </TooltipProvider>
    </QueryClientProvider>
  );
}
