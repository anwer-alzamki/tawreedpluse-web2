"use client";

import Link from "next/link";
import { AlertTriangle, ArrowRight, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { errorMessage } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Card, Skeleton } from "@/components/ui/primitives";
import { EmptyState } from "@/components/shared/states";

interface QueryLike<T> {
  data: T | undefined;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => unknown;
}

/** Dashboard card with its own loading / error / empty states, so one failing widget never blanks the page. */
export function Widget<T>({
  title,
  description,
  query,
  isEmpty,
  emptyTitle,
  actions,
  viewAllHref,
  className,
  bodyClassName,
  skeleton = "list",
  children,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  query: QueryLike<T>;
  isEmpty?: (data: T) => boolean;
  emptyTitle?: string;
  actions?: React.ReactNode;
  viewAllHref?: string;
  className?: string;
  bodyClassName?: string;
  skeleton?: "list" | "chart";
  children: (data: T) => React.ReactNode;
}) {
  const { t } = useT();
  let body: React.ReactNode;
  if (query.isLoading) {
    body =
      skeleton === "chart" ? (
        <Skeleton className="h-64 w-full rounded-btn" />
      ) : (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      );
  } else if (query.isError || query.data === undefined) {
    body = (
      <div role="alert" className="flex flex-col items-center justify-center gap-3 py-10 text-center">
        <AlertTriangle className="h-6 w-6 text-destructive" aria-hidden />
        <p className="max-w-xs text-sm text-muted-foreground">{errorMessage(query.error, t("common.errorBody"))}</p>
        <Button variant="outline" size="sm" onClick={() => query.refetch()}>
          <RefreshCw /> {t("common.retry")}
        </Button>
      </div>
    );
  } else if (isEmpty?.(query.data)) {
    body = <EmptyState title={emptyTitle ?? t("common.noData")} className="py-10" />;
  } else {
    body = children(query.data);
  }

  return (
    <Card className={cn("flex min-w-0 flex-col", className)}>
      <div className="flex flex-wrap items-start justify-between gap-2 p-5 pb-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold leading-tight tracking-tight">{title}</h2>
          {/* div, not p: descriptions may contain block content such as chart legends */}
          {description && <div className="mt-1 text-xs text-muted-foreground">{description}</div>}
        </div>
        <div className="flex items-center gap-2">
          {actions}
          {viewAllHref && (
            <Button asChild variant="ghost" size="sm">
              <Link href={viewAllHref}>
                {t("common.viewAll")} <ArrowRight className="rtl-flip" />
              </Link>
            </Button>
          )}
        </div>
      </div>
      <div className={cn("min-w-0 flex-1 px-5 pb-5", bodyClassName)}>{body}</div>
    </Card>
  );
}

/** Small segmented toggle used for chart granularity. */
export function Segmented<V extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: V;
  onChange: (v: V) => void;
  options: { value: V; label: string }[];
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-btn bg-muted p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded-[10px] px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            value === o.value && "bg-card text-foreground shadow-card",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
