"use client";

import { useCallback } from "react";
import { useAuthStore } from "@/store/auth-store";

export function hasPermission(
  user: { permissions?: string[]; roles?: string[]; isSuperAdmin?: boolean } | null | undefined,
  required: string | string[] | undefined,
  mode: "all" | "any" = "all",
) {
  if (!required || (Array.isArray(required) && required.length === 0)) return true;
  if (!user) return false;
  if (user.isSuperAdmin || user.roles?.includes("SUPER_ADMIN")) return true;
  const perms = new Set(user.permissions ?? []);
  const list = Array.isArray(required) ? required : [required];
  return mode === "all" ? list.every((p) => perms.has(p)) : list.some((p) => perms.has(p));
}

/** const can = usePermission(); can("products:create") */
export function usePermission() {
  const user = useAuthStore((s) => s.user);
  return useCallback((required: string | string[] | undefined, mode: "all" | "any" = "all") => hasPermission(user, required, mode), [user]);
}
