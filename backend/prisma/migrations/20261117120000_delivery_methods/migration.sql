-- Three Delivery Methods (HOME_DELIVERY, PICKUP_POINT, CUSTOM_LOCATION)
--
-- Additive only: no existing column, constraint or order amount is changed or removed.
--   * Adds enum DeliveryMethod, tables delivery_settings and pickup_points.
--   * Adds deliveryMethod, pickupPointId, deliveryFeeSnapshot and deliveryMethodSnapshot to orders.
--   * Seeds the three DeliverySettings rows (HOME_DELIVERY fee inherits STORE.defaultShippingFee if valid).
--   * Backfills existing orders with HOME_DELIVERY and deliveryFeeSnapshot = shippingFee.
--   * Seeds delivery:* permissions and grants them to roles holding matching settings:* permissions.

-- CreateEnum
CREATE TYPE "DeliveryMethod" AS ENUM ('HOME_DELIVERY', 'PICKUP_POINT', 'CUSTOM_LOCATION');

-- CreateTable
CREATE TABLE "delivery_settings" (
    "id" TEXT NOT NULL,
    "method" "DeliveryMethod" NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "descriptionEn" TEXT,
    "descriptionAr" TEXT,
    "fee" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "delivery_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "delivery_settings_fee_non_negative" CHECK ("fee" >= 0)
);

-- CreateTable
CREATE TABLE "pickup_points" (
    "id" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "descriptionEn" TEXT,
    "descriptionAr" TEXT,
    "city" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "fullAddress" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "contactPhone" TEXT NOT NULL,
    "fee" DECIMAL(12,2),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pickup_points_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pickup_points_fee_non_negative" CHECK ("fee" IS NULL OR "fee" >= 0)
);

-- AlterTable
ALTER TABLE "orders"
ADD COLUMN "deliveryMethod" "DeliveryMethod" NOT NULL DEFAULT 'HOME_DELIVERY',
ADD COLUMN "pickupPointId" TEXT,
ADD COLUMN "deliveryFeeSnapshot" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN "deliveryMethodSnapshot" JSONB;

-- CreateIndex
CREATE UNIQUE INDEX "delivery_settings_method_key" ON "delivery_settings"("method");

-- CreateIndex
CREATE INDEX "delivery_settings_isEnabled_sortOrder_idx" ON "delivery_settings"("isEnabled", "sortOrder");

-- CreateIndex
CREATE INDEX "pickup_points_isActive_deletedAt_city_area_idx" ON "pickup_points"("isActive", "deletedAt", "city", "area");

-- CreateIndex
CREATE INDEX "pickup_points_sortOrder_idx" ON "pickup_points"("sortOrder");

-- CreateIndex
CREATE INDEX "orders_deliveryMethod_idx" ON "orders"("deliveryMethod");

-- CreateIndex
CREATE INDEX "orders_pickupPointId_idx" ON "orders"("pickupPointId");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_pickupPointId_fkey" FOREIGN KEY ("pickupPointId") REFERENCES "pickup_points"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- Seed default delivery method settings (idempotent; preserves any existing values).
-- ---------------------------------------------------------------------------------------------
DO $$
DECLARE
  home_fee NUMERIC(12,2) := 25.00;
  raw_fee TEXT := (SELECT "value"->>'defaultShippingFee' FROM "app_settings" WHERE "key" = 'STORE');
BEGIN
  IF raw_fee ~ '^\d{1,10}(\.\d{1,2})?$' THEN
    home_fee := ROUND(raw_fee::NUMERIC, 2);
  END IF;

  INSERT INTO "delivery_settings" ("id", "method", "nameEn", "nameAr", "descriptionEn", "descriptionAr", "fee", "isEnabled", "sortOrder", "createdAt", "updatedAt")
  VALUES
    (gen_random_uuid()::text, 'HOME_DELIVERY', 'Home Delivery', 'توصيل للمنزل', 'Deliver directly to your home address', 'التوصيل مباشرة إلى عنوان منزلك', home_fee, true, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (gen_random_uuid()::text, 'PICKUP_POINT', 'Pickup Point', 'نقطة استلام', 'Collect your order from a registered pickup point', 'استلم طلبك من إحدى نقاط الاستلام المعتمدة', 0.00, true, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (gen_random_uuid()::text, 'CUSTOM_LOCATION', 'Custom Location', 'موقع مخصص', 'Deliver to a custom meeting or drop-off location', 'التوصيل إلى موقع مخصص أو نقطة التقاء', home_fee, true, 2, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
  ON CONFLICT ("method") DO NOTHING;
END $$;

-- ---------------------------------------------------------------------------------------------
-- Backfill historical orders with delivery snapshots (never modifies totals or shippingFee).
-- ---------------------------------------------------------------------------------------------
UPDATE "orders"
   SET "deliveryFeeSnapshot" = "shippingFee",
       "deliveryMethodSnapshot" = jsonb_build_object(
         'method', 'HOME_DELIVERY',
         'nameEn', 'Home Delivery',
         'nameAr', 'توصيل للمنزل',
         'methodFee', to_char("shippingFee", 'FM9999999990.00'),
         'pickupPointFee', NULL,
         'feeSource', 'LEGACY_ORDER'
       )
 WHERE "deliveryMethodSnapshot" IS NULL;

-- ---------------------------------------------------------------------------------------------
-- Permissions: delivery settings & pickup point management.
-- ---------------------------------------------------------------------------------------------
INSERT INTO "permissions" ("id", "slug", "module", "action", "description")
VALUES
  (gen_random_uuid()::text, 'delivery:view', 'delivery', 'view', 'view delivery'),
  (gen_random_uuid()::text, 'delivery:create', 'delivery', 'create', 'create delivery'),
  (gen_random_uuid()::text, 'delivery:update', 'delivery', 'update', 'update delivery'),
  (gen_random_uuid()::text, 'delivery:delete', 'delivery', 'delete', 'delete delivery')
ON CONFLICT ("slug") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId", "createdAt")
SELECT gen_random_uuid()::text, rp."roleId", np."id", CURRENT_TIMESTAMP
  FROM "role_permissions" rp
  JOIN "permissions" sp ON sp."id" = rp."permissionId"
  JOIN "permissions" np ON np."slug" IN (
    CASE WHEN sp."slug" = 'settings:view' THEN 'delivery:view' END,
    CASE WHEN sp."slug" = 'settings:update' THEN 'delivery:create' END,
    CASE WHEN sp."slug" = 'settings:update' THEN 'delivery:update' END,
    CASE WHEN sp."slug" = 'settings:update' THEN 'delivery:delete' END
  )
 WHERE sp."slug" IN ('settings:view', 'settings:update')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

