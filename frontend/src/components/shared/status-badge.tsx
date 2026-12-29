"use client";

import {
  CheckCircle2,
  CircleDashed,
  CircleSlash,
  Clock,
  Loader,
  PackageCheck,
  RotateCcw,
  Truck,
  XCircle,
  AlertTriangle,
  Archive,
  FileEdit,
  CircleDot,
} from "lucide-react";
import { Badge } from "@/components/ui/primitives";
import { useT } from "@/lib/i18n";

type Variant = "default" | "success" | "warning" | "destructive" | "muted" | "info" | "violet" | "outline";

const MAP: Record<string, { variant: Variant; icon: React.ComponentType<{ className?: string }> }> = {
  // generic
  ACTIVE: { variant: "success", icon: CheckCircle2 },
  INACTIVE: { variant: "muted", icon: CircleSlash },
  DRAFT: { variant: "muted", icon: FileEdit },
  ARCHIVED: { variant: "outline", icon: Archive },
  SUSPENDED: { variant: "destructive", icon: CircleSlash },
  // orders
  PENDING: { variant: "warning", icon: Clock },
  CONFIRMED: { variant: "info", icon: CheckCircle2 },
  PROCESSING: { variant: "violet", icon: Loader },
  SHIPPED: { variant: "default", icon: Truck },
  DELIVERED: { variant: "success", icon: PackageCheck },
  CANCELLED: { variant: "destructive", icon: XCircle },
  RETURNED: { variant: "muted", icon: RotateCcw },
  // payments
  UNPAID: { variant: "warning", icon: CircleDashed },
  PAID: { variant: "success", icon: CheckCircle2 },
  PARTIALLY_REFUNDED: { variant: "violet", icon: RotateCcw },
  REFUNDED: { variant: "muted", icon: RotateCcw },
  FAILED: { variant: "destructive", icon: XCircle },
  SUCCEEDED: { variant: "success", icon: CheckCircle2 },
  // purchase orders
  ORDERED: { variant: "info", icon: Truck },
  PARTIALLY_RECEIVED: { variant: "violet", icon: Loader },
  RECEIVED: { variant: "success", icon: PackageCheck },
  // stock state
  RESERVED: { variant: "warning", icon: Clock },
  DEDUCTED: { variant: "info", icon: CheckCircle2 },
  RELEASED: { variant: "muted", icon: RotateCcw },
  // campaigns
  SCHEDULED: { variant: "info", icon: Clock },
  ENDED: { variant: "muted", icon: CircleSlash },
  // stock levels
  IN_STOCK: { variant: "success", icon: CheckCircle2 },
  LOW_STOCK: { variant: "warning", icon: AlertTriangle },
  OUT_OF_STOCK: { variant: "destructive", icon: XCircle },
  // whatsapp inbox & wholesale qualification
  AWAITING_CONFIRMATION: { variant: "warning", icon: Clock },
  COMPLETED: { variant: "success", icon: CheckCircle2 },
  ESCALATED: { variant: "destructive", icon: AlertTriangle },
  QUEUED: { variant: "muted", icon: Clock },
  SENT: { variant: "info", icon: CheckCircle2 },
  READ: { variant: "success", icon: CheckCircle2 },
  NEW: { variant: "info", icon: CircleDot },
  QUALIFICATION_PENDING: { variant: "warning", icon: Clock },
  ELIGIBLE: { variant: "success", icon: CheckCircle2 },
  NOT_ELIGIBLE: { variant: "muted", icon: CircleSlash },
};

export function StatusBadge({ status, label, className }: { status: string | null | undefined; label?: string; className?: string }) {
  const { t } = useT();
  if (!status) return null;
  const conf = MAP[status] ?? { variant: "outline" as Variant, icon: CircleDot };
  const Icon = conf.icon;
  return (
    <Badge variant={conf.variant} className={className}>
      <Icon className="h-3 w-3" aria-hidden />
      {label ?? t(`status.${status}`)}
    </Badge>
  );
}

export function stockStatusOf(available: number, minAlert: number): "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK" {
  if (available <= 0) return "OUT_OF_STOCK";
  if (available <= minAlert) return "LOW_STOCK";
  return "IN_STOCK";
}

export function ActiveBadge({ active }: { active: boolean }) {
  return <StatusBadge status={active ? "ACTIVE" : "INACTIVE"} />;
}
