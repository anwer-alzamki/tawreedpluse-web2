"use client";

import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { useT } from "@/lib/i18n";
import { usePermission } from "@/hooks/use-permission";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/states";

/** Page-level guard: renders a friendly 403 when the user lacks the permission. */
export function RequirePermission({
  permission,
  mode = "any",
  children,
}: {
  permission: string | string[];
  mode?: "all" | "any";
  children: React.ReactNode;
}) {
  const can = usePermission();
  const { t } = useT();
  if (!can(permission, mode)) {
    return (
      <EmptyState
        icon={ShieldAlert}
        title={t("errors.forbiddenTitle")}
        description={t("errors.forbiddenBody")}
        className="py-24"
        action={
          <Button asChild variant="outline">
            <Link href="/">{t("errors.goHome")}</Link>
          </Button>
        }
      />
    );
  }
  return <>{children}</>;
}

/** Inline guard for buttons/actions. */
export function Can({ permission, children, mode = "all" }: { permission: string | string[]; children: React.ReactNode; mode?: "all" | "any" }) {
  const can = usePermission();
  return can(permission, mode) ? <>{children}</> : null;
}
