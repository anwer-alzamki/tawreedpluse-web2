import { api } from "@/lib/api-client";
import type { ListParams } from "@/types/api";
import type { ProductCurrency } from "@/lib/currency";
import type { Brand, Category, PriceHistory, Product, ProductImage, ProductVariant, StockMovement } from "@/types/models";

// ---------- Categories ----------
export interface CategoryInput {
  nameEn: string;
  nameAr: string;
  slug?: string;
  descriptionEn?: string;
  descriptionAr?: string;
  image?: string;
  icon?: string;
  parentId?: string | null;
  sortOrder?: number;
  isActive?: boolean;
}

export const categoriesService = {
  list: (params: ListParams) => api.page<Category>("/admin/categories", params),
  tree: (params: { isActive?: boolean } = {}) => api.get<Category[]>("/admin/categories", { tree: true, ...params }),
  get: (id: string) => api.get<Category>(`/admin/categories/${id}`),
  create: (body: CategoryInput) => api.post<Category>("/admin/categories", body),
  update: (id: string, body: Partial<CategoryInput>) => api.put<Category>(`/admin/categories/${id}`, body),
  remove: (id: string) => api.delete<{ id: string; deleted: boolean }>(`/admin/categories/${id}`),
  reorder: (ids: string[]) => api.put<{ reordered: number }>("/admin/categories/reorder", { ids }),
};

// ---------- Brands ----------
export interface BrandInput {
  name: string;
  slug?: string;
  logo?: string;
  descriptionEn?: string;
  descriptionAr?: string;
  countryOfOrigin?: string;
  website?: string;
  isActive?: boolean;
}

export const brandsService = {
  list: (params: ListParams) => api.page<Brand>("/admin/brands", params),
  get: (id: string) => api.get<Brand>(`/admin/brands/${id}`),
  create: (body: BrandInput) => api.post<Brand>("/admin/brands", body),
  update: (id: string, body: Partial<BrandInput>) => api.put<Brand>(`/admin/brands/${id}`, body),
  remove: (id: string) => api.delete<{ id: string; deleted: boolean }>(`/admin/brands/${id}`),
};

// ---------- Products ----------
export interface VariantInput {
  sku: string;
  barcode?: string;
  titleEn: string;
  titleAr: string;
  type: ProductVariant["type"];
  value: string;
  additionalPrice?: string;
  stockQuantity?: number;
  isActive?: boolean;
}

export interface ProductInput {
  sku: string;
  barcode?: string;
  nameEn: string;
  nameAr: string;
  descriptionEn?: string;
  descriptionAr?: string;
  shortDescEn?: string;
  shortDescAr?: string;
  categoryId: string;
  subcategoryId?: string | null;
  brandId?: string | null;
  /** Currency the prices (and variant surcharges) are entered in; the API converts SAR to YER. */
  currency?: ProductCurrency;
  purchasePrice: string;
  sellingPrice: string;
  discountPrice?: string | null;
  stockQuantity?: number;
  minStockAlert?: number;
  status?: Product["status"];
  isFeatured?: boolean;
  isBestSeller?: boolean;
  isNewArrival?: boolean;
  variants?: VariantInput[];
  /** Image URLs uploaded via /admin/uploads (create only); first becomes primary */
  imageUrls?: string[];
  /** Recorded in price history when prices change (update only) */
  priceChangeReason?: string;
}

export type BulkAction =
  | "activate"
  | "draft"
  | "archive"
  | "delete"
  | "feature"
  | "unfeature"
  | "bestseller"
  | "unbestseller"
  | "newarrival"
  | "unnewarrival"
  | "move";

export interface ImportResult {
  total: number;
  created: number;
  updated: number;
  failed: Array<{ row: number; sku?: string; error: string }>;
}

export const productsService = {
  list: (params: ListParams) => api.page<Product>("/admin/products", params),
  get: (id: string) => api.get<Product>(`/admin/products/${id}`),
  create: (body: ProductInput) => api.post<Product>("/admin/products", body),
  update: (id: string, body: Partial<ProductInput>) => api.put<Product>(`/admin/products/${id}`, body),
  remove: (id: string) => api.delete<unknown>(`/admin/products/${id}`),
  bulk: (ids: string[], action: BulkAction, categoryId?: string) =>
    api.post<{ action: BulkAction; affected: number }>("/admin/products/bulk", { ids, action, categoryId }),
  export: (format: "csv" | "xlsx", params: ListParams) =>
    api.download("/admin/products/export", { ...params, format }, `products.${format}`),
  template: (format: "csv" | "xlsx" = "csv") => api.download("/admin/products/import/template", { format }, `products-template.${format}`),
  import: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return api.upload<ImportResult>("/admin/products/import", form);
  },
  uploadImages: (id: string, files: File[]) => {
    const form = new FormData();
    files.forEach((f) => form.append("files", f));
    return api.upload<ProductImage[]>(`/admin/products/${id}/images`, form);
  },
  updateImage: (id: string, imageId: string, body: { altText?: string; isPrimary?: boolean }) =>
    api.patch<ProductImage>(`/admin/products/${id}/images/${imageId}`, body),
  deleteImage: (id: string, imageId: string) => api.delete<unknown>(`/admin/products/${id}/images/${imageId}`),
  reorderImages: (id: string, ids: string[]) => api.put<unknown>(`/admin/products/${id}/images/reorder`, { ids }),
  addVariant: (id: string, body: VariantInput) => api.post<ProductVariant>(`/admin/products/${id}/variants`, body),
  updateVariant: (id: string, variantId: string, body: Partial<VariantInput>) =>
    api.put<ProductVariant>(`/admin/products/${id}/variants/${variantId}`, body),
  deleteVariant: (id: string, variantId: string) => api.delete<unknown>(`/admin/products/${id}/variants/${variantId}`),
  priceHistory: (id: string) => api.get<PriceHistory[]>(`/admin/products/${id}/price-history`),
  addImageUrls: (id: string, urls: string[]) => api.post<ProductImage[]>(`/admin/products/${id}/images/urls`, { urls }),
  stockMovements: (id: string, params: ListParams = {}) => api.page<StockMovement>(`/admin/products/${id}/stock-movements`, params),
};
