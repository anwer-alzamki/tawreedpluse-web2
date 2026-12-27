# Beauty Studio API

Backend support for the SHELY app's Beauty Studio: nail polish, lipstick and face powder/foundation try-on, plus the skincare product experience.

Everything here is **additive**. No existing field, endpoint, status code or response wrapper changed. A client that ignores the new fields behaves exactly as before. See [beauty-studio-backend-audit.md](beauty-studio-backend-audit.md) for the audit and design decisions.

- [1. Data model](#1-data-model)
- [2. Mobile API](#2-mobile-api)
- [3. Admin API](#3-admin-api)
- [4. Media formats and dimensions](#4-media-formats-and-dimensions)
- [5. Mobile integration guide](#5-mobile-integration-guide)
- [6. Migration and rollout](#6-migration-and-rollout)
- [7. Data status: what is filled, what still needs assets](#7-data-status)
- [8. Backward compatibility](#8-backward-compatibility)

---

## 1. Data model

### 1.1 Product fields (all optional)

| Field | Type | Notes |
|---|---|---|
| `productType` | enum `ProductType` or null | `NAIL_POLISH`, `LIPSTICK`, `FACE_POWDER`, `FOUNDATION`, `BLUSH`, `HIGHLIGHTER`, `BRONZER`, `SKINCARE_CREAM`, `SKINCARE_SERUM`, `SKINCARE_GEL`, `SKINCARE_FOAM`, `SKINCARE_CLAY`, `SKINCARE_TONER`, `OTHER` |
| `texture` | enum `ProductTexture` or null | `CREAM`, `SERUM`, `GEL`, `FOAM`, `CLAY`, `TONER`, `LIQUID`, `POWDER`, `BALM`, `OIL`, `LOTION`, `STICK` |
| `finish` | enum `ProductFinish` or null | `MATTE`, `SATIN`, `CREAM`, `GLOSSY`, `SHEER`, `SHIMMER`, `PEARL`, `GLITTER`, `METALLIC`, `NATURAL`, `DEWY`, `RADIANT` |
| `ingredientsEn` / `ingredientsAr` | text or null | Max 5,000 characters each |
| `howToUseEn` / `howToUseAr` | text or null | |
| `applicationInstructionsEn` / `applicationInstructionsAr` | text or null | |
| `isVirtualTryOnEnabled` | boolean, default `false` | Can only be `true` when `virtualTryOnType` is set and not `NONE` (else 400) |
| `virtualTryOnType` | enum `VirtualTryOnType` or null | `NAIL`, `LIP`, `FACE`, `SKINCARE`, `NONE` |

Text fields follow the existing bilingual convention (`…En` / `…Ar`). Mobile responses also include the value in the request language (`ingredients`, `howToUse`, `applicationInstructions`), exactly like `description`.

### 1.2 Variant shade fields

Each variant keeps its own SKU, price (`product price + additionalPrice`), stock, availability (`isActive`) and order history. None of that changed.

| API field | Stored in | Notes |
|---|---|---|
| `shadeName` | existing `titleEn` / `titleAr` | Localized. `null` unless `type = COLOR`. |
| `hexColor` | existing `value` | `#RRGGBB` upper-case, derived from `value` on `COLOR` variants. `null` if the value is not a valid hex. |
| `shadeCode` | **new** `shadeCode` (text, max 40) | Brand shade code, e.g. `R01`. |
| `finish` | **new** `finish` (`ProductFinish`) | Optional per-shade override. Fall back to the product `finish` when null. |
| `image` | **new** media with `role = VARIANT` linked by `variantId` | First `VARIANT` image of the shade, or `null`. |
| `media` (detail only) | media linked by `variantId` | All shade media (swatch, try-on previews). |

Shade name and hex are **not** duplicated in new columns. To set them, an admin edits the variant's `titleEn` / `titleAr` and `value` (for example `"#C76B78"`), as today.

### 1.3 Media roles

Product media lives in the existing `product_images` table. Three columns were added: `role`, `mediaType` (`IMAGE` / `VIDEO`) and an optional `variantId`. Files are stored by the existing `StorageService` (local disk or S3). Only the URL and storage key are kept in PostgreSQL.

| Role | Purpose | Variant link | Video allowed | In legacy `image` / `images` / `gallery` |
|---|---|---|---|---|
| `MAIN` | Pack shot (default; all existing images) | no | no | **yes** |
| `HERO` | Extra gallery or hero shot | no | no | **yes** |
| `THUMBNAIL` | Small listing image | optional | no | no |
| `APPLICATION` | Product in use (skincare, makeup) | optional | **yes** (application video) | no |
| `TEXTURE` | Texture or swatch of the formula (skincare) | optional | no | no |
| `VARIANT` | Shade image | **required** | no | no |
| `TRY_ON_BASE` | Base photo for try-on (hand, lips/face) | optional | no | no |
| `TRY_ON_MASK` | Mask aligned with the base photo (nail or lip area) | optional | no | no |
| `TRY_ON_OVERLAY` | Optional overlay (gloss, glitter, shimmer layer) | optional | no | no |
| `TRY_ON_PREVIEW` | Ready-made preview image or video (product-level or per shade) | optional | **yes** (preview video) | no |

Rules enforced by the API:

- Only `MAIN` / `HERO` can be `isPrimary`. The first gallery image of a product becomes primary, as before.
- Gallery limit: 15 images (unchanged). Total media per product: 100.
- `variantId` must be a variant of the same product. Gallery roles cannot have one. `VARIANT` requires one.
- Deleting a variant deletes its media rows and their stored files. A deactivated variant hides its media from mobile responses.

### 1.4 Face models

Table `face_models`, used by `FACE` try-on (powder, foundation, blush, highlighter, bronzer):

| Field | Type | Notes |
|---|---|---|
| `nameEn`, `nameAr` | text | |
| `skinTone` | `LIGHT` / `MEDIUM` / `DEEP` | |
| `baseImageUrl` | URL, required | Frontal face photo |
| `faceMaskUrl` | URL or null | Full-face skin area (foundation, powder) |
| `cheekMaskUrl` | URL or null | Blush |
| `highlightMaskUrl` | URL or null | Highlighter |
| `contourMaskUrl` | URL or null | Bronzer and contour |
| `isActive` | boolean, default true | Only active models reach the app |
| `sortOrder` | int | |

URLs come from `POST /admin/uploads?folder=beauty-studio`, the same convention as banners. The backend never generates a URL.

---

## 2. Mobile API

All routes use the existing prefix `/api/v1`, the `{ success, statusCode, message, data, meta? }` wrapper, `Accept-Language: ar|en` (default `ar`), the existing pagination, and the existing public/customer access rules.

### 2.1 Product list, search, collections, cart and wishlist (extended)

`GET /products`, `/products/search`, `/products/featured`, `/products/best-sellers`, `/products/new-arrivals`, plus product cards inside `GET /cart` and `GET /wishlist`.

New optional query filters on `/products` and `/products/search`:

| Param | Example | Meaning |
|---|---|---|
| `productType` | `LIPSTICK` | Products of one Beauty Studio type |
| `virtualTryOnType` | `FACE` | Products for one try-on experience |
| `tryOn` | `true` | Only products with try-on enabled |

Beauty Studio screens should use these filters with the existing `categoryId`, pagination and sort, for example `GET /products?categoryId=<lipstick>&tryOn=true`. No separate Beauty Studio product endpoint was added.

New card fields: `productType`, `isVirtualTryOnEnabled`, `virtualTryOnType`, `finish`, `texture`. Each variant also gains `shadeName`, `shadeCode`, `hexColor`, `finish` and `image`.

### 2.2 Product detail (extended)

`GET /products/:idOrSlug` returns everything above, plus:

- `ingredients`, `howToUse`, `applicationInstructions` (request language, with `…En` / `…Ar`)
- `media[]`: every visible asset, each `{ id, url, role, mediaType, altText, sortOrder, variantId }`
- `variants[].media[]`: assets linked to that shade
- `tryOn`: `null` when `virtualTryOnType` is null or `NONE`, otherwise:

```json
{
  "type": "LIP",
  "enabled": true,
  "usesFaceModels": false,
  "baseImage": null,
  "maskImage": null,
  "overlayImage": null,
  "previewImage": null,
  "previewVideo": null,
  "applicationImage": null,
  "applicationVideo": null,
  "textureImage": null
}
```

Each asset slot is `null` or `{ id, url, mediaType }`, built from **product-level** media (`variantId = null`). The first item by `sortOrder` wins. `usesFaceModels` is `true` for `FACE`, which means the app should load `GET /beauty-studio/models`.

Real response from the development database (seeded catalog after the backfill; descriptions shortened, one variant shown):

```json
{
  "success": true,
  "statusCode": 200,
  "message": "OK",
  "data": {
    "id": "c1c92118-3584-4784-bbb9-f3f2efbc9382",
    "sku": "SHL-LIP-02",
    "slug": "matte-velvet-lipstick",
    "name": "Matte Velvet Lipstick",
    "price": "75.00",
    "finalPrice": "75.00",
    "currency": "SAR",
    "image": "http://localhost:4000/images/products/lipstick/lipstick-02.svg",
    "images": ["http://localhost:4000/images/products/lipstick/lipstick-02.svg"],
    "hasVariants": true,
    "productType": "LIPSTICK",
    "isVirtualTryOnEnabled": true,
    "virtualTryOnType": "LIP",
    "finish": "MATTE",
    "texture": null,
    "variants": [
      {
        "id": "124805a5-7a73-42df-bfd3-3774148e6998",
        "sku": "SHL-LIP-02-MAUVE",
        "title": "Mauve Kiss",
        "type": "COLOR",
        "value": "#A8677A",
        "price": "75.00",
        "finalPrice": "75.00",
        "inStock": true,
        "availableQuantity": 30,
        "shadeName": "Mauve Kiss",
        "shadeCode": null,
        "hexColor": "#A8677A",
        "finish": null,
        "image": null,
        "media": []
      }
    ],
    "gallery": [{ "url": "http://localhost:4000/images/products/lipstick/lipstick-02.svg", "altText": "Matte Velvet Lipstick" }],
    "ingredients": null,
    "howToUse": null,
    "applicationInstructions": null,
    "media": [
      {
        "id": "d6313cee-867e-4e43-810a-aec39bacb66d",
        "url": "http://localhost:4000/images/products/lipstick/lipstick-02.svg",
        "role": "MAIN",
        "mediaType": "IMAGE",
        "altText": "Matte Velvet Lipstick",
        "sortOrder": 0,
        "variantId": null
      }
    ],
    "tryOn": { "type": "LIP", "enabled": true, "usesFaceModels": false, "baseImage": null, "maskImage": null, "overlayImage": null, "previewImage": null, "previewVideo": null, "applicationImage": null, "applicationVideo": null, "textureImage": null }
  }
}
```

The response also keeps every existing field (`nameEn`, `nameAr`, `shortDescription`, `discountPrice`, `discountPercent`, `inStock`, `availableQuantity`, `brand`, `category`, `isFeatured`, `isBestSeller`, `isNewArrival`, `description*`, `barcode`, `subcategory`, `related`). They are omitted above for brevity. The image URLs are the bundled catalog artwork that already existed.

### 2.3 Face models (new)

`GET /beauty-studio/models?skinTone=LIGHT|MEDIUM|DEEP` is public, like the catalog. It returns active models ordered by `sortOrder`, and is cached for up to 5 minutes (cleared on every admin change).

```json
[
  {
    "id": "uuid",
    "name": "…",
    "nameEn": "…",
    "nameAr": "…",
    "skinTone": "MEDIUM",
    "baseImage": "<uploaded URL>",
    "faceMask": null,
    "cheekMask": "<uploaded URL>",
    "highlightMask": null,
    "contourMask": null,
    "sortOrder": 0
  }
]
```

There are currently **no face models** in any database. The list is empty until an admin creates them.

---

## 3. Admin API

All admin routes keep the existing staff authentication, audit logging and RBAC. Beauty Studio data is catalogue data, so it uses the existing `products:*` permissions, which `ADMIN` and `PRODUCT_MANAGER` already hold. `CUSTOMER_SUPPORT`, `ORDER_MANAGER` and `INVENTORY_MANAGER` can view but not change it. No new permission slugs were added, so no role needs re-assignment.

| Action | Endpoint | Permission |
|---|---|---|
| Set type, try-on, texture, finish, ingredients, instructions | `POST /admin/products`, `PUT /admin/products/:id` (new optional fields, `null` clears) | `products:create` / `products:update` |
| Filter admin list | `GET /admin/products?productType=…&virtualTryOnType=…` | `products:view` |
| Set shade code / finish (and shade name `titleEn/Ar`, hex `value`) | `POST /admin/products/:id/variants`, `PUT /admin/products/:id/variants/:variantId` | `products:update` |
| Upload media with a role | `POST /admin/products/:id/images` (multipart `files[]` + optional text fields `role`, `variantId`, `altText`) | `products:update` |
| Attach already-hosted media | `POST /admin/products/:id/images/urls` `{ urls, role?, variantId?, altText?, mediaType? }` | `products:update` |
| Change role / variant link / alt / primary | `PATCH /admin/products/:id/images/:imageId` `{ role?, variantId?, altText?, isPrimary? }` | `products:update` |
| Reorder / delete media | `PUT /admin/products/:id/images/reorder`, `DELETE /admin/products/:id/images/:imageId` | `products:update` |
| See all media of a product | `GET /admin/products/:id`: `images` = gallery (unchanged), new `media` = every role; variants include `hexColor` | `products:view` |
| Upload a face model image or mask | `POST /admin/uploads?folder=beauty-studio` (field `file`) | any staff (unchanged) |
| List / get face models | `GET /admin/beauty-studio/models?skinTone&isActive&search&page&limit`, `GET …/:id` | `products:view` |
| Create / update face model | `POST /admin/beauty-studio/models`, `PUT …/:id` | `products:create` / `products:update` |
| Activate / deactivate | `PATCH /admin/beauty-studio/models/:id/status` `{ isActive }` | `products:update` |
| Reorder / delete | `PUT /admin/beauty-studio/models/reorder` `{ ids }`, `DELETE …/:id` | `products:update` / `products:delete` |

Without `role`, the image endpoints behave exactly as before: they create `MAIN` gallery images. The responses of the `/images*` endpoints now list every media row of the product, each with `role`, `mediaType` and `variantId`. The dashboard re-fetches product detail after these calls, so it is unaffected.

Examples:

```bash
# Lip mask (multipart)
curl -X POST "$API/admin/products/$PRODUCT_ID/images" -H "Authorization: Bearer $ADMIN" \
  -F "files=@lip-mask.png" -F "role=TRY_ON_MASK"

# Shade image for one variant
curl -X POST "$API/admin/products/$PRODUCT_ID/images" -H "Authorization: Bearer $ADMIN" \
  -F "files=@rose-swatch.webp" -F "role=VARIANT" -F "variantId=$VARIANT_ID"

# Skincare application video
curl -X POST "$API/admin/products/$PRODUCT_ID/images" -H "Authorization: Bearer $ADMIN" \
  -F "files=@apply.mp4" -F "role=APPLICATION"

# Product metadata
curl -X PUT "$API/admin/products/$PRODUCT_ID" -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \
  -d '{"ingredientsEn":"…","ingredientsAr":"…","howToUseEn":"…","howToUseAr":"…"}'

# Face model: upload the images first, then create the model with the returned URLs
curl -X POST "$API/admin/uploads?folder=beauty-studio" -H "Authorization: Bearer $ADMIN" -F "file=@model-medium.jpg"
curl -X POST "$API/admin/beauty-studio/models" -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \
  -d '{"nameEn":"Model 2","nameAr":"العارضة 2","skinTone":"MEDIUM","baseImageUrl":"<url>","faceMaskUrl":"<url>","cheekMaskUrl":"<url>"}'
```

The dashboard (`frontend/`) was **not** changed. These endpoints are available through the API and Swagger (`/api/docs`). Dashboard screens for them are a separate task.

---

## 4. Media formats and dimensions

**Enforced by the backend.** The file type is detected from its bytes; the file name and client MIME type are ignored.

| | Formats | Size limit |
|---|---|---|
| Images (all roles) | JPEG, PNG, WebP, GIF | `UPLOAD_MAX_MB` (default 5 MB) per file. The request limit is 10 MB per file, max 10 files per request. |
| Videos (`APPLICATION`, `TRY_ON_PREVIEW` only) | MP4, MOV, WebM | Same limits. Raise `UPLOAD_MAX_MB` (and the 10 MB multer limit in `products.controller.ts`) for longer clips, or host videos externally and attach them with `POST …/images/urls` and `mediaType: "VIDEO"`. |

**Recommended for the app.** These are not enforced; agree final values with the Flutter team.

| Asset | Recommendation |
|---|---|
| Gallery (`MAIN`, `HERO`) | Square, ≥ 1200×1200, WebP or JPEG |
| `THUMBNAIL` | Square, 400×400 |
| `VARIANT` shade image | Square, ≥ 600×600 |
| `APPLICATION`, `TEXTURE` | 4:5 portrait, ≥ 1080×1350 |
| `TRY_ON_BASE` (hand, lips/face) and face model `baseImage` | Portrait, ≥ 1080×1440, even lighting, neutral background, sRGB JPEG or WebP |
| `TRY_ON_MASK` and face model masks | **Same pixel size and framing as their base image.** PNG with alpha (opaque = apply colour, transparent = keep) or 8-bit grayscale (white = apply). One file per region. |
| `TRY_ON_OVERLAY` | PNG with alpha, same size as the base |
| Videos | MP4 (H.264 + AAC), ≤ 15 s, ≤ 1080p |

---

## 5. Mobile integration guide

1. **Feature detection.** If a field is missing or `null`, treat it as "not configured". Older backends simply don't send these keys.
2. **Entry points.** Show the try-on button when `isVirtualTryOnEnabled && tryOn != null`. Choose the screen from `virtualTryOnType`:
   - `NAIL` / `LIP`: render `variants[].hexColor`. Use `tryOn.baseImage` + `tryOn.maskImage` when present; otherwise use the device camera or the app's bundled model.
   - `FACE`: load `GET /beauty-studio/models`, pick a model (by `skinTone`), then tint with the shade's `hexColor`: `faceMask` for `FACE_POWDER` / `FOUNDATION`, `cheekMask` for `BLUSH`, `highlightMask` for `HIGHLIGHTER`, `contourMask` for `BRONZER`. Hide the products whose mask is `null` on the selected model.
   - `SKINCARE`: show `tryOn.applicationImage` / `applicationVideo` / `textureImage`, plus `texture`, `ingredients`, `howToUse`, `applicationInstructions`.
3. **Shades.** Use `shadeName ?? title` and `hexColor`. Skip swatches whose `hexColor` is null. Use `variant.finish ?? product.finish`. Show `variant.image` when present.
4. **Ordering.** Add to cart with the variant `id`, as today. Price and stock come from the variant, as today.
5. **Listing screens.** `GET /products?virtualTryOnType=LIP&tryOn=true&page=1&limit=20`.

Dart sketch:

```dart
final p = res['data'];
final tryOn = p['tryOn'];
if (p['isVirtualTryOnEnabled'] == true && tryOn != null) {
  switch (tryOn['type']) {
    case 'LIP':
    case 'NAIL':
      final shades = (p['variants'] as List).where((v) => v['hexColor'] != null).toList();
      final base = tryOn['baseImage']?['url'];   // may be null: fall back to camera / bundled model
      final mask = tryOn['maskImage']?['url'];
      break;
    case 'FACE':
      final models = (await api.get('/beauty-studio/models'))['data'] as List;
      break;
  }
}
final finish = variant['finish'] ?? p['finish'];
```

---

## 6. Migration and rollout

Migration: `prisma/migrations/20261107120000_beauty_studio`. It is additive only: 7 enums, nullable or defaulted columns on `products`, `product_variants` and `product_images`, the new table `face_models`, 4 indexes and 1 foreign key. It contains no `DROP`, rename or type change. Existing images become `role = MAIN`, `mediaType = IMAGE`.

> **Important:** `backend/.env` currently points at the Neon branch **`production`**. Nothing in this change was run against it. `prisma migrate deploy` is a Prisma CLI command, so the seed guard below does not protect it. Always check the target first.

### 6.1 Development branch (do this first)

```bash
# from the repo root: create/switch to a dev branch, then write its URLs into backend/.env
neon checkout beauty-studio-dev
neon env pull --file backend/.env --service postgres
grep NEON_BRANCH backend/.env                      # must NOT say production

cd backend
npx prisma migrate status                          # prints the target host/db; check it
npx prisma migrate deploy                          # never `migrate reset` / `db push`
npm run beauty:backfill                            # dry run: prints what would change
npm run beauty:backfill -- --apply                 # fill-blanks catalog update
```

`npm run prisma:seed` also runs the backfill, after the existing catalog seed. Both are idempotent.

**Safety guard.** `prisma:seed` and `beauty:backfill --apply` now refuse to write when `NEON_BRANCH` contains "prod" or `NODE_ENV=production`. They load `backend/.env` first, and shell-exported variables take precedence. To deliberately run them on production, after a backup, set `ALLOW_PRODUCTION_DB_WRITE=true`.

### 6.2 Production (after the dev branch is verified)

1. Create a Neon branch from `production` as a restore point.
2. `npx prisma migrate deploy` against production. The currently deployed backend keeps working on the migrated schema, because it only adds objects.
3. Deploy the backend build that contains this change. It reads the new columns, so it must run **after** step 2.
4. `npm run beauty:backfill` (dry run) and review the output, then `ALLOW_PRODUCTION_DB_WRITE=true npm run beauty:backfill -- --apply`.
5. Upload the try-on assets and create face models in the admin API.

Rollback: the migration only adds objects, so the previous backend version keeps working against the migrated schema. Rolling back the code does not require rolling back the database.

### 6.3 Tests

```bash
npm test                     # unit tests (no database)
# e2e: real app + disposable LOCAL database only (the suite refuses non-localhost URLs)
export DATABASE_URL=postgresql://<user>@127.0.0.1:<port>/<disposable_db> DATABASE_URL_UNPOOLED=$DATABASE_URL NEON_BRANCH=local
npx prisma migrate deploy && npm run prisma:seed && npm run test:e2e
```

---

## 7. Data status

The catalog backfill matches products by SKU against `prisma/seed/beauty-studio-data.ts`. It fills only empty fields and never touches prices, stock, categories, variants or images. It was verified on a disposable local copy of the seeded catalog. **The live database has not been updated.**

| Category | Populated by the backfill | Still needed |
|---|---|---|
| Nail polish (10) | `productType` NAIL_POLISH, `virtualTryOnType` NAIL; try-on enabled on the 7 products with shades (20 shades, all with hex); `finish` on 5 (GLOSSY ×2, MATTE, PEARL, GLITTER) | Finish for 5 products; hand base image and nail mask; optional per-shade previews; shade codes; ingredients and how to use |
| Lipstick (10) | LIPSTICK / LIP; try-on enabled on all 10 (26 shades, all with hex); `finish` on 9; `texture` on 3 (LIQUID, BALM, OIL) | Finish for SHL-LIP-06 ("semi-matte"); lips base image and lip mask; per-shade previews; shade codes; ingredients |
| Face powder (10) | FACE_POWDER ×4, FOUNDATION, BLUSH ×2, HIGHLIGHTER ×2, BRONZER; FACE try-on enabled on the 6 products with shades (12 skin-tone + 3 blush + 2 highlighter shades); `texture` POWDER on 7; `finish` on 2 | **Face models** (base + face, cheek, highlight and contour masks for LIGHT / MEDIUM / DEEP); shades for the 4 palettes/duos/translucent powder (no variants); ingredients |
| Skincare (10) | SKINCARE_CREAM ×4, SERUM, GEL ×2, FOAM, CLAY, TONER; `texture` on all 10; `virtualTryOnType` SKINCARE with try-on **disabled** | Application images or videos and texture images; then enable try-on per product. Ingredients (INCI), how to use, application instructions. |

Judgement calls recorded in `beauty-studio-data.ts` for the catalog team to review: SHL-PWD-04 *Blush & Glow Palette* → BLUSH (mixed palette), SHL-SKN-03 *gel-cream* → GEL, lip gloss / balm / oil → LIPSTICK (there is no GLOSS type).

Differences from the brief to confirm against the live database: the seed has **6** face-powder products with variants (the brief says 7), and **2** skincare products have volume variants (the brief says none).

Nothing was invented: no ingredients, instructions, shade codes or media URLs were created. Every try-on asset field returns `null` until an admin uploads the file.

---

## 8. Backward compatibility

- No field was removed, renamed or retyped. New keys appear alongside existing ones, and new nullable fields are present with `null`.
- `image`, `images` and `gallery` (mobile), the admin `images` and list thumbnail, order-item snapshots, the analytics "top products" image, and the product export/import `imageUrls` only ever use gallery roles (`MAIN`, `HERO`). Masks, try-on bases and shade images can never become a product's thumbnail or an order image. A regression test proves the order snapshot would otherwise pick up a mask.
- The product import still replaces URL-based gallery images, and now keeps Beauty Studio media.
- Cart, wishlist and checkout requests and responses are unchanged, apart from the extra card fields.
- `POST /admin/uploads` stays image/PDF-only (it gains a `beauty-studio` folder). Video is accepted only on the product media endpoint for the two video roles.
