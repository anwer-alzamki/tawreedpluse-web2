-- Dual currency (YER base + SAR) for product pricing.
--
-- Additive only: no existing price, order, payment or history value is changed.
--   * products.currency records the currency the existing prices were entered in. Before this
--     migration every amount was in the store currency (app_settings STORE.currency, default SAR),
--     so existing products are tagged with that currency.
--   * The new …YER columns are filled from the original only for YER products. SAR products keep
--     NULL until an administrator saves the first SAR→YER rate (no rate is hardcoded here); the app
--     hides unpriced products from customers until then.
--   * Existing orders keep currency 'SAR' and their amounts; only the column defaults change.

-- Guard first, before any DDL: Prisma does not wrap a migration in a transaction, so aborting here
-- leaves the database untouched. Existing prices can only be classified as YER or SAR.
DO $$
DECLARE
  legacy TEXT := COALESCE((SELECT "value"->>'currency' FROM "app_settings" WHERE "key" = 'STORE'), 'SAR');
BEGIN
  IF legacy NOT IN ('YER', 'SAR') THEN
    RAISE EXCEPTION 'Store currency is %, which is not YER or SAR: convert existing prices manually before migrating', legacy;
  END IF;
END $$;

-- CreateEnum
CREATE TYPE "Currency" AS ENUM ('YER', 'SAR');

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "currency" "Currency" NOT NULL DEFAULT 'YER',
ADD COLUMN     "discountPriceYER" DECIMAL(12,2),
ADD COLUMN     "purchasePriceYER" DECIMAL(12,2),
ADD COLUMN     "sellingPriceYER" DECIMAL(12,2);

-- AlterTable
ALTER TABLE "product_variants" ADD COLUMN     "additionalPriceYER" DECIMAL(12,2);

-- AlterTable
ALTER TABLE "product_price_history" ADD COLUMN     "newCurrency" "Currency",
ADD COLUMN     "oldCurrency" "Currency";

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "exchangeRate" DECIMAL(14,4),
ALTER COLUMN "currency" SET DEFAULT 'YER';

-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "originalCurrency" "Currency",
ADD COLUMN     "originalUnitPrice" DECIMAL(12,2);

-- AlterTable
ALTER TABLE "payments" ALTER COLUMN "currency" SET DEFAULT 'YER';

-- CreateTable
CREATE TABLE "exchange_rates" (
    "id" TEXT NOT NULL,
    "currency" "Currency" NOT NULL,
    "rate" DECIMAL(14,4) NOT NULL,
    "previousRate" DECIMAL(14,4),
    "productsRecalculated" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "changedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exchange_rates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "exchange_rates_rate_positive" CHECK ("rate" > 0)
);

-- CreateIndex
CREATE INDEX "exchange_rates_currency_createdAt_idx" ON "exchange_rates"("currency", "createdAt");

-- CreateIndex
CREATE INDEX "products_currency_idx" ON "products"("currency");

-- AddForeignKey
ALTER TABLE "exchange_rates" ADD CONSTRAINT "exchange_rates_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- Data: tag existing prices with the currency they were entered in.
-- ---------------------------------------------------------------------------------------------
DO $$
DECLARE
  legacy TEXT := COALESCE((SELECT "value"->>'currency' FROM "app_settings" WHERE "key" = 'STORE'), 'SAR');
BEGIN
  UPDATE "products" SET "currency" = legacy::"Currency";

  UPDATE "product_price_history"
     SET "oldCurrency" = CASE WHEN "oldValue" IS NULL THEN NULL ELSE legacy::"Currency" END,
         "newCurrency" = CASE WHEN "newValue" IS NULL THEN NULL ELSE legacy::"Currency" END;
END $$;

-- YER products: the YER value is the entered value.
UPDATE "products"
   SET "purchasePriceYER" = "purchasePrice",
       "sellingPriceYER"  = "sellingPrice",
       "discountPriceYER" = "discountPrice"
 WHERE "currency" = 'YER';

UPDATE "product_variants" v
   SET "additionalPriceYER" = v."additionalPrice"
  FROM "products" p
 WHERE p."id" = v."productId" AND p."currency" = 'YER';

-- ---------------------------------------------------------------------------------------------
-- Permissions: exchange-rate management. Roles that can view/update store settings get the matching
-- currency permission (keeps role edits made in the dashboard; SUPER_ADMIN passes every check anyway).
-- ---------------------------------------------------------------------------------------------
INSERT INTO "permissions" ("id", "slug", "module", "action", "description")
VALUES (gen_random_uuid()::text, 'currency:view', 'currency', 'view', 'view currency'),
       (gen_random_uuid()::text, 'currency:update', 'currency', 'update', 'update currency')
ON CONFLICT ("slug") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId", "createdAt")
SELECT gen_random_uuid()::text, rp."roleId", np."id", CURRENT_TIMESTAMP
  FROM "role_permissions" rp
  JOIN "permissions" sp ON sp."id" = rp."permissionId"
  JOIN "permissions" np ON np."slug" = CASE sp."slug" WHEN 'settings:view' THEN 'currency:view' WHEN 'settings:update' THEN 'currency:update' END
 WHERE sp."slug" IN ('settings:view', 'settings:update')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
