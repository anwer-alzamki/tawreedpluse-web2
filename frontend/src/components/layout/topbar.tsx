"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Languages, LogOut, Menu, Moon, Search, Sun, UserRound } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFormat } from "@/lib/format";
import { cn, initials } from "@/lib/utils";
import { usePreferences } from "@/store/preferences-store";
import { useUiStore } from "@/store/ui-store";
import { useAuthStore } from "@/store/auth-store";
import { usePermission } from "@/hooks/use-permission";
import { authService } from "@/services/auth.service";
import { notificationsService } from "@/services/notifications.service";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage, Badge } from "@/components/ui/primitives";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/menus";

function GlobalSearch() {
  const { t } = useT();
  const router = useRouter();
  const [q, setQ] = useState("");
  return (
    <form
      role="search"
      className="relative hidden w-full max-w-md md:block"
      onSubmit={(e) => {
        e.preventDefault();
        const term = q.trim();
        if (!term) return;
        // Order numbers start with TWD- (or legacy SHL-), SKUs/names go to products, otherwise customers.
        if (/^(twd|shl)-/i.test(term)) router.push(`/orders?search=${encodeURIComponent(term)}`);
        else if (/@|^\+?\d{6,}$/.test(term)) router.push(`/customers?search=${encodeURIComponent(term)}`);
        else router.push(`/products?search=${encodeURIComponent(term)}`);
      }}
    >
      <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={t("topbar.searchPlaceholder")}
        aria-label={t("common.search")}
        className="h-10 rounded-full border-transparent bg-muted ps-9 focus-visible:bg-card"
      />
    </form>
  );
}

function NotificationsBell() {
  const { t, pick } = useT();
  const f = useFormat();
  const qc = useQueryClient();
  const can = usePermission();
  const enabled = can("notifications:view");
  const prevUnreadRef = useRef<number | null>(null);
  const count = useQuery({
    queryKey: ["notifications", "unread-count"],
    queryFn: notificationsService.unreadCount,
    refetchInterval: 10_000,
    refetchOnWindowFocus: true,
    enabled,
  });
  const [open, setOpen] = useState(false);
  const unread = count.data?.count ?? 0;

  useEffect(() => {
    if (prevUnreadRef.current !== null && unread > prevUnreadRef.current) {
      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["notifications", "bell"] });
      qc.invalidateQueries({ queryKey: ["notifications", "list"] });
    }
    prevUnreadRef.current = unread;
  }, [unread, qc]);

  const list = useQuery({
    queryKey: ["notifications", "bell"],
    queryFn: () => notificationsService.list({ limit: 8 }),
    enabled: enabled && open,
  });
  const markAll = useMutation({
    mutationFn: notificationsService.markAllRead,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });
  const markOne = useMutation({
    mutationFn: notificationsService.markRead,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });

  if (!enabled) return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`${t("topbar.notifications")}${unread ? ` (${unread})` : ""}`}>
          <Bell className="!size-5" />
          {unread > 0 && (
            <span className="absolute end-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[360px] max-w-[calc(100vw-2rem)] p-0">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <p className="font-semibold">{t("topbar.notifications")}</p>
          {unread > 0 && (
            <Button variant="link" size="sm" onClick={() => markAll.mutate()} disabled={markAll.isPending}>
              {t("topbar.markAllRead")}
            </Button>
          )}
        </div>
        <div className="max-h-[360px] overflow-y-auto scrollbar-thin">
          {list.isLoading ? (
            <p className="p-6 text-center text-sm text-muted-foreground">{t("common.loading")}</p>
          ) : !list.data?.data.length ? (
            <p className="p-6 text-center text-sm text-muted-foreground">{t("topbar.noNotifications")}</p>
          ) : (
            <ul>
              {list.data.data.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => !n.readAt && markOne.mutate(n.id)}
                    className={cn("flex w-full gap-3 border-b border-border px-4 py-3 text-start transition-colors hover:bg-accent/50", !n.readAt && "bg-accent/30")}
                  >
                    <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-primary")} aria-hidden />
                    <span className="min-w-0 flex-1 space-y-0.5">
                      <span className="block text-sm font-medium">{pick(n, "title")}</span>
                      <span className="line-clamp-2 block text-xs text-muted-foreground">{pick(n, "body")}</span>
                      <span className="block text-[11px] text-muted-foreground">{f.relative(n.createdAt)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="p-2">
          <Button asChild variant="ghost" className="w-full" onClick={() => setOpen(false)}>
            <Link href="/notifications">{t("common.viewAll")}</Link>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function Topbar() {
  const { t, locale } = useT();
  const theme = usePreferences((s) => s.theme);
  const toggleTheme = usePreferences((s) => s.toggleTheme);
  const toggleLocale = usePreferences((s) => s.toggleLocale);
  const setMobile = useUiStore((s) => s.setMobileNav);
  const user = useAuthStore((s) => s.user);
  const clear = useAuthStore((s) => s.clear);
  const router = useRouter();
  const qc = useQueryClient();

  async function logout() {
    try {
      await authService.logout();
    } finally {
      clear();
      qc.clear();
      router.replace("/login");
    }
  }

  return (
    <header className="no-print sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-border bg-card/85 px-4 backdrop-blur supports-[backdrop-filter]:bg-card/70 sm:px-6">
      <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMobile(true)} aria-label={t("common.toggleMenu")}>
        <Menu className="!size-5" />
      </Button>
      <GlobalSearch />
      <div className="ms-auto flex items-center gap-1">
        <Button variant="ghost" size="sm" onClick={toggleLocale} aria-label={t("topbar.switchLanguage")} className="gap-1.5 px-2.5">
          <Languages className="!size-[18px]" />
          <span className="text-xs font-semibold">{locale === "ar" ? "EN" : "ع"}</span>
        </Button>
        <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label={t("topbar.toggleTheme")}>
          {theme === "dark" ? <Sun className="!size-[18px]" /> : <Moon className="!size-[18px]" />}
        </Button>
        <NotificationsBell />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="ms-1 flex items-center gap-2 rounded-full p-0.5 pe-2 transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={t("topbar.account")}
            >
              <Avatar className="h-8 w-8">
                {user?.avatar && <AvatarImage src={user.avatar} alt="" />}
                <AvatarFallback>{initials(user?.fullName)}</AvatarFallback>
              </Avatar>
              <span className="hidden max-w-[140px] truncate text-sm font-medium sm:block">{user?.fullName}</span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuLabel className="normal-case tracking-normal">
              <span className="block text-sm font-semibold text-foreground">{user?.fullName}</span>
              <span className="block truncate text-xs font-normal">{user?.email}</span>
              <span className="mt-1.5 flex flex-wrap gap-1">
                {user?.roles.map((r) => (
                  <Badge key={r} variant="default" className="text-[10px]">
                    {r.replace(/_/g, " ")}
                  </Badge>
                ))}
              </span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href="/profile">
                <UserRound /> {t("nav.profile")}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void logout()} destructive>
              <LogOut className="rtl-flip" /> {t("nav.logout")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
