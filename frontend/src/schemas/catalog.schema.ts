import { z } from "zod";
import { PRODUCT_CURRENCIES, amountLessThan, isPositiveAmount } from "@/lib/currency";

const slug = z
  .string()
  .trim()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Lowercase letters, numbers and dashes")
  .max(90)
  .or(z.literal(""));

export const money = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,2})?$/, "Enter an amount like 149.00");

export const optionalMoney = money.or(z.literal(""));

export const categorySchema = z.object({
  nameEn: z.string().trim().min(2).max(80),
  nameAr: z.string().trim().min(2).max(80),
  slug,
  descriptionEn: z.string().max(1000).optional(),
  descriptionAr: z.string().max(1000).optional(),
  image: z.string().nullable().optional(),
  icon: z.string().max(200).optional(),
  parentId: z.string().optional(),
  sortOrder: z.coerce.number().int().min(0),
  isActive: z.boolean(),
});
export type CategoryValues = z.infer<typeof categorySchema>;

export const brandSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug,
  logo: z.string().nullable().optional(),
  descriptionEn: z.string().max(2000).optional(),
  descriptionAr: z.string().max(2000).optional(),
  countryOfOrigin: z.string().max(80).optional(),
  website: z.string().trim().url("Enter a full URL (https://…)").max(300).or(z.literal("")),
  isActive: z.boolean(),
});
export type BrandValues = z.infer<typeof brandSchema>;

export const variantSchema = z.object({
  id: z.string().optional(),
  sku: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]{2,60}$/, "2–60 chars: letters, numbers, . _ -"),
  barcode: z.string().trim().max(64).optional(),
  titleEn: z.string().trim().min(1).max(80),
  titleAr: z.string().trim().min(1).max(80),
  type: z.enum(["SIZE", "COLOR", "VOLUME"]),
  value: z.string().trim().min(1).max(60),
  additionalPrice: money,
  stockQuantity: z.coerce.number().int().min(0),
  isActive: z.boolean(),
});
export type VariantValues = z.infer<typeof variantSchema>;

export const productSchema = z
  .object({
    sku: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._-]{2,60}$/, "2–60 chars: letters, numbers, . _ -"),
    barcode: z.string().trim().max(40).optional(),
    nameEn: z.string().trim().min(2).max(200),
    nameAr: z.string().trim().min(2).max(200),
    descriptionEn: z.string().max(10000).optional(),
    descriptionAr: z.string().max(10000).optional(),
    shortDescEn: z.string().max(300).optional(),
    shortDescAr: z.string().max(300).optional(),
    categoryId: z.string().min(1, "Required"),
    subcategoryId: z.string().optional(),
    brandId: z.string().optional(),
    /** Currency the prices (and variant extra prices) are entered in. */
    currency: z.enum(PRODUCT_CURRENCIES),
    purchasePrice: money,
    sellingPrice: money,
    discountPrice: optionalMoney,
    stockQuantity: z.coerce.number().int().min(0),
    minStockAlert: z.coerce.number().int().min(0),
    status: z.enum(["ACTIVE", "DRAFT", "ARCHIVED"]),
    isFeatured: z.boolean(),
    isBestSeller: z.boolean(),
    isNewArrival: z.boolean(),
    variants: z.array(variantSchema),
    imageUrls: z.array(z.string()),
    priceChangeReason: z.string().max(200).optional(),
  })
  .refine((v) => isPositiveAmount(v.sellingPrice), { path: ["sellingPrice"], message: "Selling price must be greater than 0" })
  .refine((v) => !v.discountPrice || isPositiveAmount(v.discountPrice), { path: ["discountPrice"], message: "Discount price must be greater than 0" })
  .refine((v) => !v.discountPrice || amountLessThan(v.discountPrice, v.sellingPrice), {
    path: ["discountPrice"],
    message: "Discount price must be lower than the selling price",
  });
export type ProductValues = z.infer<typeof productSchema>;
