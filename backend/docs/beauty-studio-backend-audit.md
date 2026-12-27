# Beauty Studio: backend audit

Audit date: 2026-11-07. Scope: `backend/` (NestJS 10, Prisma 5, PostgreSQL). Baseline before any change: `prisma validate` OK, `typecheck` 0 errors, `lint` 0 errors, `jest` 3 suites / 28 tests passing.

## 1. Database target (read this first)

`backend/.env` and the root `.env.local` both point `DATABASE_URL` / `DATABASE_URL_UNPOOLED` at the Neon branch **`production`** (`NEON_BRANCH=production`, branch id `br-crimson-queen-badc7ucg`). The root `.neon` file also selects `branch: production`. There is no development branch configured.

Consequence: no migration, seed or catalog-update script was run against the configured database. See `docs/beauty-studio-api.md` › *Migration* for how to apply the changes to a development branch first.

## 2. Existing product and variant structure

| Model | Relevant fields | Notes |
|---|---|---|
| `Category` (`categories`) | `nameEn/Ar`, `slug`, `parentId`, `image`, `icon` | Self-relation gives sub-categories. The **Subcategory** concept is `Product.subcategoryId → Category`. There is no separate Subcategory table. |
| `Brand` (`brands`) | `name`, `slug`, `logo` | |
| `Product` (`products`) | `sku`, `slug`, `nameEn/Ar`, `descriptionEn/Ar`, `shortDescEn/Ar`, `categoryId`, `subcategoryId`, `brandId`, `purchasePrice`, `sellingPrice`, `discountPrice`, `stockQuantity`, `reservedQuantity`, `status`, flags | Bilingual copy uses `…En` / `…Ar` column pairs. Money is `Decimal(12,2)`. Soft delete via `deletedAt`. |
| `ProductVariant` (`product_variants`) | `sku`, `barcode`, `titleEn/Ar`, `type` (`SIZE`/`COLOR`/`VOLUME`), `value`, `additionalPrice`, `stockQuantity`, `reservedQuantity`, `isActive` | Each variant already has its own SKU, price (`product price + additionalPrice`), stock and availability (`isActive`). When a product has variants, product stock is the maintained sum of its variants. |
| `ProductImage` (`product_images`) | `url`, `storageKey`, `altText`, `sortOrder`, `isPrimary` | One flat gallery per product. No role, no variant link, no media type. |

## 3. Existing image handling

- `StorageService` (`src/common/storage/storage.service.ts`) stores files on local disk (`/uploads`) or any S3-compatible bucket and returns `{ url, key }`. Only URLs and keys go into Postgres; no binary data is stored there.
- `validateUpload` checks magic bytes. Allowed kinds today: `image` (JPEG, PNG, WebP, GIF) and `document` (PDF). There is no video support.
- Admin product image endpoints (`products:update`):
  `POST /admin/products/:id/images` (multipart `files[]`), `POST …/images/urls`, `PUT …/images/reorder`, `PATCH …/images/:imageId` (`altText`, `isPrimary`), `DELETE …/images/:imageId`. There is a limit of 15 images per product.
- `POST /admin/uploads?folder=…` is a generic single-file upload for any signed-in staff member. Banners and campaigns store the returned URL.
- Seeded catalog images are SVG illustrations served from `backend/public/images/products/…`. `scripts/generate-product-svgs.ts` generates them from `art` in the seed data.
- Image consumers that pick "the first image" (`orderBy isPrimary desc, sortOrder asc`): public card/detail, admin list/detail, cart, wishlist, the checkout order-item snapshot (`orders.service.ts`), analytics top products (raw SQL), inventory, brands, purchases, and product export/import.
  **Risk:** if role-tagged media (masks, try-on bases) shares the table, every one of these must be limited to gallery roles. Otherwise a mask could become a product thumbnail or an order snapshot image.
- Product import (`products-transfer.service.ts`) deletes all URL-based images (`storageKey: null`) before re-adding `imageUrls`. It must be limited to gallery roles so it never deletes try-on assets.

## 4. Existing shade and finish data

| Data | Where it exists today |
|---|---|
| Shade name | `ProductVariant.titleEn` / `titleAr` on `COLOR` variants (e.g. "Rose Nude" / "نود وردي"). Bilingual already. |
| Hex colour | `ProductVariant.value` on `COLOR` variants. All 63 seeded colour variants (20 nail, 26 lipstick, 17 face powder) hold a valid `#RRGGBB` value. |
| Shade code | None. The seed's variant `code` only survives as the SKU suffix (`SHL-LIP-01-NUDE`). It is an internal code, not a brand shade code. |
| Finish | None in the DB. The seed has `art.finish` (artwork hint only) and finish words in descriptions ("matte", "satin", "high-gloss"…). |
| Texture, ingredients, how to use | None in the DB. Some ingredients are mentioned inside descriptions, but there is no structured INCI list. |
| Product type / try-on | None. |

### Catalog in the seed (`prisma/seed/catalog-data.ts`) compared with the brief

| Category | Brief | Seed data | Match |
|---|---|---|---|
| Nail Polish | 10 products, 7 with variants, 20 shades | 10, 7 with variants, 20 colour variants | ✅ |
| Lipstick | 10, 10 with variants, 26 shades | 10, 10, 26 | ✅ |
| Face Powder | 10, 7 with variants, 12 skin-tone + 3 blush + 2 highlighter | 10, **6** with variants, 12 + 3 + 2 = 17 shades | ⚠️ 6 products have variants, not 7 |
| Skincare Creams | 10, no variants | 10, **2 with VOLUME variants** (SHL-SKN-01 50/100 ml, SHL-SKN-06 150/250 ml) | ⚠️ |

The live database was not queried, because the only configured target is production. It may differ from the seed if products were edited in the dashboard. The catalog-update script therefore matches by SKU and only fills empty fields.

## 5. Missing fields

- Product: `productType`, `texture`, `finish`, `ingredients`, `howToUse`, `applicationInstructions`, `isVirtualTryOnEnabled`, `virtualTryOnType`.
- Variant: `shadeCode`, `finish`, variant-specific media. `shadeName` and `hexColor` **already exist** as `titleEn/Ar` and `value`. They are exposed under the new names rather than duplicated (see §6).
- Media: `role`, `mediaType` (image/video), optional `variantId`.
- Face models for powder/foundation try-on: no table.
- Video uploads: no magic-byte signatures for MP4/MOV/WebM.

## 6. Proposed schema changes (all additive)

```prisma
enum ProductType      { NAIL_POLISH LIPSTICK FACE_POWDER FOUNDATION BLUSH HIGHLIGHTER BRONZER
                        SKINCARE_CREAM SKINCARE_SERUM SKINCARE_GEL SKINCARE_FOAM SKINCARE_CLAY SKINCARE_TONER OTHER }
enum VirtualTryOnType { NAIL LIP FACE SKINCARE NONE }
enum ProductTexture   { CREAM SERUM GEL FOAM CLAY TONER LIQUID POWDER BALM OIL LOTION STICK }
enum ProductFinish    { MATTE SATIN CREAM GLOSSY SHEER SHIMMER PEARL GLITTER METALLIC NATURAL DEWY RADIANT }
enum MediaRole        { MAIN HERO THUMBNAIL APPLICATION TEXTURE VARIANT TRY_ON_BASE TRY_ON_MASK TRY_ON_OVERLAY TRY_ON_PREVIEW }
enum MediaType        { IMAGE VIDEO }
enum SkinTone         { LIGHT MEDIUM DEEP }

Product        + productType?, texture?, finish?, ingredientsEn/Ar?, howToUseEn/Ar?,
                 applicationInstructionsEn/Ar?, isVirtualTryOnEnabled (default false), virtualTryOnType?
ProductVariant + shadeCode?, finish?, media ProductImage[]
ProductImage   + role (default MAIN), mediaType (default IMAGE), variantId? → ProductVariant (cascade)
FaceModel      (new table face_models): nameEn, nameAr, skinTone, baseImageUrl, faceMaskUrl?, cheekMaskUrl?,
                 highlightMaskUrl?, contourMaskUrl?, isActive, sortOrder
```

Design decisions:

1. **Extend `product_images` instead of adding a media table.** The table already carries `url` and `storageKey`, so role-based media reuses the existing upload, storage and cleanup code. Existing rows default to `role = MAIN, mediaType = IMAGE`, which keeps them exactly as they behave today.
2. **Gallery roles are `MAIN` and `HERO`.** Every existing "images" output (`image`, `images`, `gallery`, thumbnails, order snapshots, exports) is limited to these roles, so existing consumers never see masks or try-on bases. Only gallery-role images can be `isPrimary`.
3. **Variant media uses `ProductImage.variantId`, not `ProductVariant.imageId`.** This avoids a circular foreign key, allows several images per shade (swatch plus try-on preview), and gives cascade cleanup for free.
4. **`shadeName` and `hexColor` are derived, not stored.** `shadeName = titleEn/Ar` and `hexColor = value` for `COLOR` variants whose value is a valid hex. Storing them again would create two sources of truth that drift apart. Only `shadeCode` and `finish` are new variant columns.
5. **Ingredients and instructions are bilingual** (`…En` / `…Ar`), matching every other text field. Public APIs return `ingredients` in the request language plus both raw fields, like `description`.
6. **Face model images are URLs from `POST /admin/uploads`**, the same convention as banners and campaigns.
7. **Permissions reuse `products:*`.** Try-on assets and face models are catalogue data. New permission slugs would only reach the existing `ADMIN` and `PRODUCT_MANAGER` roles after a manual assignment (the seed applies defaults only when a role is first created).
8. **Video** (`MediaType.VIDEO`) is detected from magic bytes (MP4/MOV/WebM). It is accepted only for the `APPLICATION` and `TRY_ON_PREVIEW` roles on the product media upload. The generic `/admin/uploads` stays image-only.

## 7. Endpoints that need extensions

| Endpoint | Change |
|---|---|
| `GET /products`, `/products/featured`, `/best-sellers`, `/new-arrivals`, `/search` (cards) | Add optional `productType`, `isVirtualTryOnEnabled`, `virtualTryOnType`, `finish`, `texture`. Variants gain `shadeName`, `shadeCode`, `hexColor`, `finish`, `image`. New filters `productType`, `virtualTryOnType`, `tryOn`. |
| `GET /products/:idOrSlug` | Adds the fields above plus `ingredients`, `howToUse`, `applicationInstructions` (with En/Ar), `media[]` (role-tagged) and `tryOn`. |
| Cart / wishlist / home sections | Inherit the card additions (they reuse `PUBLIC_CARD_SELECT` / `toCard`). |
| `POST/PUT /admin/products`, variant endpoints | Accept the new optional fields. |
| `/admin/products/:id/images*` | Accept `role`, `variantId`, `altText` (and `mediaType` for URLs). Videos allowed for `APPLICATION` / `TRY_ON_PREVIEW`. |
| `GET /admin/products/:id` | `images` stays gallery-only (what the dashboard renders). New `media[]` lists every asset with its role. |
| **New** `GET /beauty-studio/models` | Public. Active face models with base image and masks. |
| **New** `/admin/beauty-studio/models` | CRUD and reorder for face models (`products:*`). |
| Order checkout snapshot, analytics top products, export/import, inventory/brand/purchase thumbnails | Limited to gallery roles (no response shape change). |
