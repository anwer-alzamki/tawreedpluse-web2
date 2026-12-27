"use client";

import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { Card, Skeleton } from "@/components/ui/primitives";

export function StatCard({
  label,
  value,
  icon: Icon,
  hint,
  tone = "primary",
  loading,
  index = 0,
}: {
  label: string;
  value: React.ReactNode;
  icon: React.ComponentType<{ className?: string }>;
  hint?: React.ReactNode;
  tone?: "primary" | "success" | "warning" | "destructive" | "info";
  loading?: boolean;
  index?: number;
}) {
  const toneClass = {
    primary: "bg-primary-soft text-primary",
    success: "bg-success-soft text-success",
    warning: "bg-warning-soft text-[rgb(var(--warning))]",
    destructive: "bg-destructive-soft text-destructive",
    info: "bg-[#e8f1fc] text-[#1f5fae] dark:bg-[#1c2a3d] dark:text-[#8db8f0]",
  }[tone];

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: index * 0.04 }}>
      <Card className="relative h-full overflow-hidden p-5 transition-shadow hover:shadow-soft">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <p className="text-sm font-medium text-muted-foreground">{label}</p>
            {loading ? (
              <Skeleton className="h-8 w-28" />
            ) : (
              <p className="truncate text-2xl font-semibold tracking-tight text-foreground tabular">{value}</p>
            )}
          </div>
          <div className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl", toneClass)}>
            <Icon className="h-5 w-5" aria-hidden />
          </div>
        </div>
        {hint && <div className="mt-3 text-xs text-muted-foreground">{hint}</div>}
      </Card>
    </motion.div>
  );
}
