import { cn } from "@/lib/utils";

/** tawreedpluse.ye emblem: a mint-emerald supply parcel with a crisp "+" mark. */
export function LogoMark({ className, title = "tawreedpluse.ye" }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={cn("h-10 w-10", className)} role="img" aria-label={title}>
      <defs>
        <linearGradient id="tawreed-mint" x1="4" y1="4" x2="44" y2="44" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#52C2A1" />
          <stop offset="0.55" stopColor="#3BA587" />
          <stop offset="1" stopColor="#147A5D" />
        </linearGradient>
      </defs>
      <rect x="3" y="3" width="42" height="42" rx="12" fill="url(#tawreed-mint)" />
      <rect x="4" y="4" width="40" height="40" rx="11" fill="none" stroke="#fff" strokeOpacity="0.24" strokeWidth="1" />
      <path
        d="M22.5 11.4a3 3 0 0 1 3 0l7.5 4.3a3 3 0 0 1 1.5 2.6v11.4a3 3 0 0 1-1.5 2.6l-7.5 4.3a3 3 0 0 1-3 0L15 32.3a3 3 0 0 1-1.5-2.6V18.3a3 3 0 0 1 1.5-2.6l7.5-4.3Z"
        fill="#fff"
      />
      <path d="M24 18.2v11.6M18.2 24h11.6" fill="none" stroke="#147A5D" strokeWidth="3.6" strokeLinecap="round" />
      <circle cx="37.5" cy="10.5" r="2.2" fill="#F3E96B" />
    </svg>
  );
}

export function Logo({ className, collapsed, subtitle }: { className?: string; collapsed?: boolean; subtitle?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <LogoMark className="h-9 w-9 shrink-0" />
      {!collapsed && (
        <div className="flex min-w-0 flex-col leading-none">
          <span className="truncate font-display text-[17px] font-bold tracking-tight text-foreground" dir="ltr">
            tawreedpluse.ye
          </span>
          {subtitle && <span className="mt-1 truncate text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">{subtitle}</span>}
        </div>
      )}
    </div>
  );
}
