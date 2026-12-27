"use client";

import Link from "next/link";
import { Compass } from "lucide-react";
import { useT } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/states";

export default function NotFound() {
  const { t } = useT();
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4">
      <EmptyState
        icon={Compass}
        title={t("errors.notFoundTitle")}
        description={t("errors.notFoundBody")}
        className="py-24"
        action={
          <Button asChild>
            <Link href="/">{t("errors.goHome")}</Link>
          </Button>
        }
      />
    </main>
  );
}
