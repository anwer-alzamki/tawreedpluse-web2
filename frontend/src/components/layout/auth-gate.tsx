"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { refreshSession } from "@/lib/api-client";
import { useAuthStore } from "@/store/auth-store";
import { LogoMark } from "@/components/shared/logo";

/**
 * Protects dashboard routes. The access token lives only in memory, so on a
 * fresh page load we exchange the httpOnly refresh cookie for a new session.
 */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const status = useAuthStore((s) => s.status);
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status !== "idle") return;
    useAuthStore.getState().setStatus("loading");
    void refreshSession().then((ok) => {
      if (!ok) useAuthStore.getState().clear();
    });
  }, [status]);

  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [status, router, pathname]);

  if (status !== "authenticated") {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4" role="status" aria-live="polite">
        <LogoMark className="h-14 w-14 animate-pulse" />
        <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden />
      </div>
    );
  }
  return <>{children}</>;
}
