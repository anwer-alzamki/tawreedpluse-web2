# Three Delivery Methods: Technical Impact Report & Migration Plan

Audit date: 2026-11-17. Scope: `backend/` (NestJS 10, Prisma 5, PostgreSQL). Baseline before changes: `npm test` (26 suites, 249 tests), `npm run lint`, and `npm run typecheck` all passing.

## 1. Environment & Safety Check

- `.neon` selects `branch: "production"`, while `backend/.env` sets `NEON_BRANCH=dev` pointing to Neon (`neondb`).
- **No migrations or data changes were applied to Neon Production (or any Neon branch).** Production rollout requires a separate backup branch, review, execution plan, and explicit approval.

## 2. Existing Architecture Inspection

| Component | Current Implementation | Impact & Decision |
|---|---|---|
| `CustomerAddress` (`customer_addresses`) | Saved addresses (`title`, `recipientName`, `phone`, `country`, `city`, `district`, `street`, `buildingNo`, `postalCode`, `notes`, `isDefault`, `deletedAt`) | Keep model intact (no field duplication). Map `district -> area`, `buildingNo -> buildingDetails`, `phone -> contactPhone`, `notes -> instructions` when `addressId` is used for `HOME_DELIVERY`. |
| `Order` (`orders`) | Has `shippingFee Decimal(12,2)`, `shippingAddress Json`, `subtotal`, `discountAmount`, `taxAmount`, `totalAmount`, `currency` (`YER`) | Extend additively with `deliveryMethod` (`DeliveryMethod`, default `HOME_DELIVERY`), `pickupPointId` (`String?`), `deliveryFeeSnapshot` (`Decimal(12,2)`), and `deliveryMethodSnapshot` (`Json?`). Reuse `shippingAddress` as the immutable delivery details snapshot and keep `shippingFee` aligned with `deliveryFeeSnapshot` so existing analytics SQL and legacy clients remain unbroken. |
| `order-pricing.ts` (`computeTotals`) | Calculates `subtotal`, `discountAmount`, `shippingFee`, `taxAmount` (`(afterDiscount + shippingFee) * taxRatePercent / 100`), `totalAmount` in `YER` (`Decimal`, half-up to 2 dp) | Add optional `explicitDeliveryFee` parameter. When an explicit `DeliveryMethod` is used, use the backend-resolved `DeliverySettings` / `PickupPoint` YER fee directly (never overridden by `STORE.freeShippingThreshold` legacy defaults). Keep legacy `computeTotals(lines, store, coupon)` unchanged for `CartService` and legacy `{ addressId }` checkout. |
| `OrdersService.create` | Requires `addressId`, reads `STORE` settings, reserves inventory inside `$transaction`, applies coupon, creates order & status history | Replace direct `addressId`-only lookup with `DeliveryService.resolveDeliverySelection(...)` inside the transaction. Support `HOME_DELIVERY`, `PICKUP_POINT`, and `CUSTOM_LOCATION`, plus backward-compatible legacy `{ addressId }` payloads (defaulting to `HOME_DELIVERY`). |
| `OrdersService.customerOrder` / `get` / `list` / `export` | Selects order items, payments, status history, `shippingAddress`, `shippingFee` | Include `deliveryMethod`, `pickupPointId`, `pickupPoint`, `deliveryFeeSnapshot`, `deliveryMethodSnapshot`, and `deliveryDetails` alias. Support filtering admin orders by `deliveryMethod`. |
| `SettingsService` / `ContentService` (`STORE`) | Stores `defaultShippingFee`, `freeShippingThreshold`, `taxRatePercent`, `currency='YER'` in `app_settings` | Synchronize `STORE.defaultShippingFee` <-> `DeliverySettings(HOME_DELIVERY).fee` bidirectionally when either is updated so legacy settings reads/tests (`currency.e2e-spec.ts`) and `GET /cart` stay consistent. |
| `AnalyticsService` | Aggregates `o."shippingFee"` and `o.subtotal - o."discountAmount" + o."shippingFee"` for `DELIVERED` orders | Automatically remains accurate because `Order.shippingFee` persists the exact YER delivery fee across all three delivery methods. |
| `decimal-json.ts` | Overrides `Prisma.Decimal.prototype.toJSON` to always emit `.toFixed(2)` | Store `PickupPoint.latitude` and `PickupPoint.longitude` as `Float?` (`DOUBLE PRECISION`) instead of `Decimal` so GPS coordinates retain full precision and are not truncated to 2 decimal places during JSON serialization. |
| `Permissions` (`permission.catalog.ts`) | Defines `module:action` slugs (`settings:*`, `orders:*`, etc.) | Add `delivery: ['view', 'create', 'update', 'delete']`, grant `delivery:view` to `ORDER_MANAGER` / `CUSTOMER_SUPPORT` in `SYSTEM_ROLES`, and backfill `delivery:*` from `settings:view` / `settings:update` in the SQL migration. |

## 3. Proposed Database Migration (`20261117120000_delivery_methods`)

The migration is strictly **additive** and **non-destructive**:
1. Creates enum `DeliveryMethod` (`HOME_DELIVERY`, `PICKUP_POINT`, `CUSTOM_LOCATION`).
2. Creates table `delivery_settings` (`method` unique, `nameEn`, `nameAr`, `descriptionEn`, `descriptionAr`, `fee` `DECIMAL(12,2) >= 0`, `isEnabled`, `sortOrder`).
3. Creates table `pickup_points` (`nameEn`, `nameAr`, `descriptionEn`, `descriptionAr`, `city`, `area`, `fullAddress`, `latitude`, `longitude`, `contactPhone`, `fee` nullable `DECIMAL(12,2) >= 0`, `isActive`, `sortOrder`, `deletedAt`).
4. Alters table `orders` to add `deliveryMethod` (default `HOME_DELIVERY`), `pickupPointId` (nullable FK to `pickup_points.id` `ON DELETE SET NULL`), `deliveryFeeSnapshot` (`DECIMAL(12,2)` default `0`), and `deliveryMethodSnapshot` (`JSONB`), plus indexes on `deliveryMethod` and `pickupPointId`.
5. Seeds the 3 `delivery_settings` rows (`HOME_DELIVERY` inheriting `STORE.defaultShippingFee` when valid, `PICKUP_POINT` = `0.00`, `CUSTOM_LOCATION` = `home_fee`).
6. Backfills existing `orders` with `deliveryFeeSnapshot = shippingFee` and a legacy `deliveryMethodSnapshot`.
7. Seeds `delivery:view/create/update/delete` permissions and grants them to roles holding `settings:view` / `settings:update`.

## 4. Rollback & Compatibility Guarantees

- Existing Flutter customer app and Next.js Admin Portal are untouched.
- Existing `POST /orders` payloads with `{ addressId }` only (omitting `deliveryMethod`) resolve to `HOME_DELIVERY` in backward-compatible mode without breaking legacy addresses that omit `district`, `buildingNo`, or `notes`.
- Explicit `deliveryMethod` selections strictly validate all required method-specific fields.
- Customer-submitted fee/price fields remain rejected by the global `ValidationPipe` (`forbidNonWhitelisted: true`).
- Rollback safety: because the migration only adds new enum values/tables/nullable-or-defaulted columns, previous backend builds continue functioning against the migrated schema without data loss.

