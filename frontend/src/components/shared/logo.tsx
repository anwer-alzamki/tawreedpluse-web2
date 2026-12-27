import { cn } from "@/lib/utils";

/** SHELY monogram: a soft petal-drop mark with an "S" ribbon. */
export function LogoMark({ className, title = "SHELY" }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={cn("h-10 w-10", className)} role="img" aria-label={title}>
      <defs>
        <linearGradient id="shely-petal" x1="8" y1="4" x2="40" y2="44" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#F2A9C4" />
          <stop offset="0.55" stopColor="#E98BAF" />
          <stop offset="1" stopColor="#D96B96" />
        </linearGradient>
      </defs>
      <path
        d="M24 3c9.5 7.6 17 15.4 17 25.2C41 37.6 33.4 45 24 45S7 37.6 7 28.2C7 18.4 14.5 10.6 24 3Z"
        fill="url(#shely-petal)"
      />
      <path
        d="M30.2 19.4c-1.4-2-3.6-3.1-6.2-3.1-3.6 0-6.1 2-6.1 4.8 0 6.2 12.6 3.6 12.6 10.3 0 3.1-2.8 5.4-6.7 5.4-3 0-5.5-1.3-6.9-3.6"
        fill="none"
        stroke="#fff"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <circle cx="33.5" cy="12.5" r="1.6" fill="#fff" opacity="0.85" />
    </svg>
  );
}

export function Logo({ className, collapsed, subtitle }: { className?: string; collapsed?: boolean; subtitle?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <LogoMark className="h-9 w-9 shrink-0" />
      {!collapsed && (
        <div className="flex flex-col leading-none">
          <span className="font-display text-[22px] font-semibold tracking-[0.18em] text-foreground" dir="ltr">
            SHELY
          </span>
          {subtitle && <span className="mt-1 text-[10px] font-medium uppercase tracking-[0.2em] text-muted-foreground">{subtitle}</span>}
        </div>
      )}
    </div>
  );
}
