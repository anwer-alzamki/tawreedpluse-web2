"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { usePermission } from "@/hooks/use-permission";
import { useUiStore } from "@/store/ui-store";
import { Logo } from "@/components/shared/logo";
import { SimpleTooltip } from "@/components/ui/primitives";
import { Dialog, SheetContent, DialogTitle } from "@/components/ui/dialog";
import { NAV } from "./nav-config";

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NavList({ collapsed, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const { t } = useT();
  const can = usePermission();

  return (
    <nav aria-label="Main" className="flex-1 space-y-5 overflow-y-auto px-3 py-4 scrollbar-thin">
      {NAV.map((group) => {
        const items = group.items.filter((i) => can(i.permission, "any"));
        if (!items.length) return null;
        return (
          <div key={group.labelKey} className="space-y-1">
            {!collapsed && (
              <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground/80">{t(group.labelKey)}</p>
            )}
            {items.map((item) => {
              const active = isActive(pathname, item.href);
              const Icon = item.icon;
              const link = (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "group relative flex items-center gap-3 rounded-btn px-3 py-2.5 text-sm font-medium transition-colors",
                    collapsed && "justify-center px-0",
                    active ? "bg-primary-soft text-primary" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                  )}
                >
                  {active && <span className="absolute inset-y-2 start-0 w-1 rounded-full bg-primary" aria-hidden />}
                  <Icon className={cn("h-[18px] w-[18px] shrink-0", active ? "text-primary" : "text-muted-foreground group-hover:text-foreground")} />
                  {!collapsed && <span className="truncate">{t(item.labelKey)}</span>}
                </Link>
              );
              return collapsed ? (
                <SimpleTooltip key={item.href} content={t(item.labelKey)} side="right">
                  {link}
                </SimpleTooltip>
              ) : (
                link
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}

export function Sidebar() {
  const { t } = useT();
  const collapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggle = useUiStore((s) => s.toggleSidebar);
  const mobileOpen = useUiStore((s) => s.mobileNavOpen);
  const setMobile = useUiStore((s) => s.setMobileNav);

  return (
    <>
      <aside
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 flex-col border-e border-border bg-sidebar transition-[width] duration-200 lg:flex",
          collapsed ? "w-[76px]" : "w-[264px]",
        )}
      >
        <div className={cn("flex h-16 items-center border-b border-border px-5", collapsed && "justify-center px-0")}>
          <Link href="/" aria-label="tawreedpluse.ye dashboard">
            <Logo collapsed={collapsed} subtitle={t("app.tagline")} />
          </Link>
        </div>
        <NavList collapsed={collapsed} />
        <div className="border-t border-border p-3">
          <button
            type="button"
            onClick={toggle}
            className={cn(
              "flex w-full items-center gap-3 rounded-btn px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground",
              collapsed && "justify-center px-0",
            )}
            aria-label={collapsed ? t("common.expandSidebar") : t("common.collapseSidebar")}
          >
            {collapsed ? <PanelLeftOpen className="h-[18px] w-[18px] rtl-flip" /> : <PanelLeftClose className="h-[18px] w-[18px] rtl-flip" />}
            {!collapsed && t("common.collapseSidebar")}
          </button>
        </div>
      </aside>

      <Dialog open={mobileOpen} onOpenChange={setMobile}>
        <SheetContent side="start" aria-describedby={undefined}>
          <DialogTitle className="sr-only">{t("common.toggleMenu")}</DialogTitle>
          <div className="flex h-16 items-center border-b border-border px-5">
            <Logo subtitle={t("app.tagline")} />
          </div>
          <NavList onNavigate={() => setMobile(false)} />
        </SheetContent>
      </Dialog>
    </>
  );
}
