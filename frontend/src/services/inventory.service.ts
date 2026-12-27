import { api } from "@/lib/api-client";
import type { ListParams, Money } from "@/types/api";
import type { ManualStockOperation, StockMovement } from "@/types/models";

export interface StockVariantRow {
  id: string;
  sku: string;
  titleEn: string;
  titleAr: string;
  stockQuantity: number;
  reservedQuantity: number;
  isActive: boolean;
}

/** One row per product (variants are nested). Mirrors InventoryAdminService.shape(). */
export interface StockRow {
  id: string;
  sku: string;
  nameEn: string;
  nameAr: string;
  stockQuantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  minStockAlert: number;
  purchasePrice: Money;
  sellingPrice: Money;
  stockValue: Money;
  status: "ACTIVE" | "DRAFT" | "ARCHIVED";
  stockStatus: "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK";
  image: string | null;
  updatedAt: string;
  category: { id: string; nameEn: string; nameAr: string } | null;
  brand: { id: string; name: string } | null;
  variants: StockVariantRow[];
}

export interface AdjustmentInput {
  productId: string;
  variantId?: string;
  type: ManualStockOperation;
  /** units to add/remove, or for ADJUSTMENT the new on-hand quantity */
  quantity: number;
  reason: string;
}

export interface InventoryAlerts {
  lowStock: StockRow[];
  outOfStock: StockRow[];
}

export interface InventorySummary {
  totalProducts: number;
  totalUnits: number;
  reservedUnits: number;
  stockValueAtCost: Money;
  stockValueAtRetail: Money;
  lowStockCount: number;
  outOfStockCount: number;
  byCategory: Array<{ id: string; nameEn: string; nameAr: string; units: number; value: Money }>;
  last30Days: Array<{ type: string; count: number; quantity: number }>;
}

export const inventoryService = {
  stock: (params: ListParams) => api.page<StockRow>("/admin/inventory/stock", params),
  movements: (params: ListParams) => api.page<StockMovement>("/admin/inventory/movements", params),
  adjust: (body: AdjustmentInput) => api.post<StockMovement>("/admin/inventory/adjustments", body),
  alerts: () => api.get<InventoryAlerts>("/admin/inventory/alerts"),
  summary: () => api.get<InventorySummary>("/admin/inventory/summary"),
  export: (params: ListParams, format: "csv" | "xlsx" = "csv") =>
    api.download("/admin/inventory/export", { ...params, format }, `inventory.${format}`),
};
