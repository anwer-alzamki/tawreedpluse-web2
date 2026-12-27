-- Dynamic Payment Methods
--
-- Additive only: no existing column, enum value, constraint, or order amount is altered or dropped.
--   * Adds enums PaymentMethodType and PaymentFeeType, and table payment_methods.
--   * Adds paymentMethodId, paymentFeeSnapshot, and paymentMethodSnapshot to orders.
--   * Adds paymentMethodId and paymentMethodSnapshot to payments.
--   * Seeds starter payment methods only when none with those codes exist (idempotent).
--   * Backfills paymentMethodSnapshot on historical orders and payments without modifying totals.
--   * Seeds payment_methods:* RBAC permissions and grants them to roles holding matching permissions.

-- CreateEnum
CREATE TYPE "PaymentMethodType" AS ENUM (
    'BANK_TRANSFER',
    'ELECTRONIC_WALLET',
    'MONEY_TRANSFER',
    'CASH',
    'CARD',
    'CUSTOM'
);

-- CreateEnum
CREATE TYPE "PaymentFeeType" AS ENUM (
    'NONE',
    'FIXED',
    'PERCENTAGE'
);

-- CreateTable
CREATE TABLE "payment_methods" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "type" "PaymentMethodType" NOT NULL DEFAULT 'CUSTOM',
    "legacyMethod" "PaymentMethod",
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "providerNameEn" TEXT,
    "providerNameAr" TEXT,
    "descriptionEn" TEXT,
    "descriptionAr" TEXT,
    "instructionsEn" TEXT,
    "instructionsAr" TEXT,
    "logoUrl" TEXT,
    "beneficiaryName" TEXT,
    "accountNumber" TEXT,
    "iban" TEXT,
    "walletNumber" TEXT,
    "phoneNumber" TEXT,
    "transferDetailsEn" TEXT,
    "transferDetailsAr" TEXT,
    "feeType" "PaymentFeeType" NOT NULL DEFAULT 'NONE',
    "feeValue" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "availableCities" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "allowedDeliveryMethods" "DeliveryMethod"[] NOT NULL DEFAULT ARRAY[]::"DeliveryMethod"[],
    "minOrderAmount" DECIMAL(12,2),
    "maxOrderAmount" DECIMAL(12,2),
    "requiresTransferProof" BOOLEAN NOT NULL DEFAULT false,
    "autoMarkPaidOnDelivery" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_methods_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payment_methods_fee_non_negative" CHECK ("feeValue" >= 0),
    CONSTRAINT "payment_methods_fee_percentage_range" CHECK ("feeType" <> 'PERCENTAGE' OR "feeValue" <= 100),
    CONSTRAINT "payment_methods_min_amount_non_negative" CHECK ("minOrderAmount" IS NULL OR "minOrderAmount" >= 0),
    CONSTRAINT "payment_methods_max_amount_non_negative" CHECK ("maxOrderAmount" IS NULL OR "maxOrderAmount" >= 0),
    CONSTRAINT "payment_methods_amount_bounds" CHECK ("minOrderAmount" IS NULL OR "maxOrderAmount" IS NULL OR "minOrderAmount" <= "maxOrderAmount")
);

-- AlterTable: orders
ALTER TABLE "orders"
ADD COLUMN "paymentMethodId" TEXT,
ADD COLUMN "paymentFeeSnapshot" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN "paymentMethodSnapshot" JSONB;

-- AlterTable: payments
ALTER TABLE "payments"
ADD COLUMN "paymentMethodId" TEXT,
ADD COLUMN "paymentMethodSnapshot" JSONB;

-- CreateIndex
CREATE UNIQUE INDEX "payment_methods_code_key" ON "payment_methods"("code");
CREATE INDEX "payment_methods_isActive_deletedAt_sortOrder_idx" ON "payment_methods"("isActive", "deletedAt", "sortOrder");
CREATE INDEX "payment_methods_type_idx" ON "payment_methods"("type");
CREATE INDEX "payment_methods_legacyMethod_idx" ON "payment_methods"("legacyMethod");
CREATE INDEX "payment_methods_deletedAt_idx" ON "payment_methods"("deletedAt");
CREATE INDEX "orders_paymentMethodId_idx" ON "orders"("paymentMethodId");
CREATE INDEX "payments_paymentMethodId_idx" ON "payments"("paymentMethodId");

-- AddForeignKey
ALTER TABLE "orders"
ADD CONSTRAINT "orders_paymentMethodId_fkey"
FOREIGN KEY ("paymentMethodId") REFERENCES "payment_methods"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "payments"
ADD CONSTRAINT "payments_paymentMethodId_fkey"
FOREIGN KEY ("paymentMethodId") REFERENCES "payment_methods"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- Seed initial default payment methods (idempotent; admin can edit, disable, or delete anytime)
-- ---------------------------------------------------------------------------------------------
INSERT INTO "payment_methods" (
    "id", "code", "type", "legacyMethod",
    "nameEn", "nameAr", "descriptionEn", "descriptionAr",
    "instructionsEn", "instructionsAr",
    "feeType", "feeValue",
    "requiresTransferProof", "autoMarkPaidOnDelivery",
    "isActive", "sortOrder", "createdAt", "updatedAt"
)
VALUES
(
    gen_random_uuid()::text,
    'cash-on-delivery',
    'CASH',
    'CASH_ON_DELIVERY',
    'Cash on Delivery',
    'الدفع عند الاستلام',
    'Pay in cash upon receiving your order',
    'ادفع نقداً عند استلام طلبك',
    'Please have the exact order total ready in YER upon delivery or pickup.',
    'يرجى تجهيز مبلغ الطلب بالريال اليمني عند التوصيل أو الاستلام.',
    'NONE',
    0.00,
    false,
    true,
    true,
    0,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
),
(
    gen_random_uuid()::text,
    'bank-transfer',
    'BANK_TRANSFER',
    'BANK_TRANSFER',
    'Bank Transfer',
    'تحويل بنكي',
    'Transfer the order total to our store bank account',
    'قم بتحويل مبلغ الطلب إلى الحساب البنكي للمتجر',
    'Transfer the order total and keep the transfer reference ready for confirmation.',
    'قم بتحويل إجمالي الطلب واحتفظ برقم الحوالة أو الإيصال لتأكيد الطلب.',
    'NONE',
    0.00,
    true,
    false,
    true,
    1,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
)
ON CONFLICT ("code") DO NOTHING;

-- ---------------------------------------------------------------------------------------------
-- Backfill immutable snapshots on historical orders and payments (never alters historical totals)
-- ---------------------------------------------------------------------------------------------
UPDATE "orders" o
   SET "paymentMethodId" = COALESCE(o."paymentMethodId", pm."id"),
       "paymentMethodSnapshot" = jsonb_build_object(
           'paymentMethodId', COALESCE(o."paymentMethodId", pm."id"),
           'code', COALESCE(pm."code", lower(replace(o."paymentMethod"::text, '_', '-'))),
           'type', COALESCE(pm."type"::text, CASE o."paymentMethod"
               WHEN 'CASH_ON_DELIVERY' THEN 'CASH'
               WHEN 'CREDIT_CARD' THEN 'CARD'
               WHEN 'APPLE_PAY' THEN 'CARD'
               WHEN 'BANK_TRANSFER' THEN 'BANK_TRANSFER'
               ELSE 'CUSTOM'
           END),
           'nameEn', COALESCE(pm."nameEn", CASE o."paymentMethod"
               WHEN 'CASH_ON_DELIVERY' THEN 'Cash on Delivery'
               WHEN 'CREDIT_CARD' THEN 'Credit Card'
               WHEN 'APPLE_PAY' THEN 'Apple Pay'
               WHEN 'BANK_TRANSFER' THEN 'Bank Transfer'
               WHEN 'TABBY' THEN 'Tabby'
               WHEN 'TAMARA' THEN 'Tamara'
               ELSE o."paymentMethod"::text
           END),
           'nameAr', COALESCE(pm."nameAr", CASE o."paymentMethod"
               WHEN 'CASH_ON_DELIVERY' THEN 'الدفع عند الاستلام'
               WHEN 'CREDIT_CARD' THEN 'بطاقة ائتمانية'
               WHEN 'APPLE_PAY' THEN 'Apple Pay'
               WHEN 'BANK_TRANSFER' THEN 'تحويل بنكي'
               WHEN 'TABBY' THEN 'تابي'
               WHEN 'TAMARA' THEN 'تمارا'
               ELSE o."paymentMethod"::text
           END),
           'providerNameEn', pm."providerNameEn",
           'providerNameAr', pm."providerNameAr",
           'beneficiaryName', pm."beneficiaryName",
           'accountIdentifier', COALESCE(pm."walletNumber", pm."accountNumber", pm."iban", pm."phoneNumber"),
           'accountNumber', pm."accountNumber",
           'iban', pm."iban",
           'walletNumber', pm."walletNumber",
           'phoneNumber', pm."phoneNumber",
           'transferDetailsEn', pm."transferDetailsEn",
           'transferDetailsAr', pm."transferDetailsAr",
           'instructionsEn', pm."instructionsEn",
           'instructionsAr', pm."instructionsAr",
           'logoUrl', pm."logoUrl",
           'feeType', 'NONE',
           'feeValue', '0.00',
           'feeAmount', '0.00',
           'currency', o."currency",
           'requiresTransferProof', COALESCE(pm."requiresTransferProof", false),
           'autoMarkPaidOnDelivery', (o."paymentMethod" = 'CASH_ON_DELIVERY'),
           'snapshotAt', to_char(o."placedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
       )
  FROM (SELECT DISTINCT ON ("legacyMethod") * FROM "payment_methods" WHERE "legacyMethod" IS NOT NULL ORDER BY "legacyMethod", "sortOrder") pm
 WHERE o."paymentMethodSnapshot" IS NULL
   AND pm."legacyMethod" = o."paymentMethod";

-- Remaining historical orders whose legacy enum had no seeded row (e.g. CREDIT_CARD, APPLE_PAY, TABBY, TAMARA)
UPDATE "orders" o
   SET "paymentMethodSnapshot" = jsonb_build_object(
           'paymentMethodId', NULL,
           'code', lower(replace(o."paymentMethod"::text, '_', '-')),
           'type', CASE o."paymentMethod"
               WHEN 'CASH_ON_DELIVERY' THEN 'CASH'
               WHEN 'CREDIT_CARD' THEN 'CARD'
               WHEN 'APPLE_PAY' THEN 'CARD'
               WHEN 'BANK_TRANSFER' THEN 'BANK_TRANSFER'
               ELSE 'CUSTOM'
           END,
           'nameEn', CASE o."paymentMethod"
               WHEN 'CASH_ON_DELIVERY' THEN 'Cash on Delivery'
               WHEN 'CREDIT_CARD' THEN 'Credit Card'
               WHEN 'APPLE_PAY' THEN 'Apple Pay'
               WHEN 'BANK_TRANSFER' THEN 'Bank Transfer'
               WHEN 'TABBY' THEN 'Tabby'
               WHEN 'TAMARA' THEN 'Tamara'
               ELSE o."paymentMethod"::text
           END,
           'nameAr', CASE o."paymentMethod"
               WHEN 'CASH_ON_DELIVERY' THEN 'الدفع عند الاستلام'
               WHEN 'CREDIT_CARD' THEN 'بطاقة ائتمانية'
               WHEN 'APPLE_PAY' THEN 'Apple Pay'
               WHEN 'BANK_TRANSFER' THEN 'تحويل بنكي'
               WHEN 'TABBY' THEN 'تابي'
               WHEN 'TAMARA' THEN 'تمارا'
               ELSE o."paymentMethod"::text
           END,
           'providerNameEn', NULL,
           'providerNameAr', NULL,
           'beneficiaryName', NULL,
           'accountIdentifier', NULL,
           'accountNumber', NULL,
           'iban', NULL,
           'walletNumber', NULL,
           'phoneNumber', NULL,
           'transferDetailsEn', NULL,
           'transferDetailsAr', NULL,
           'instructionsEn', NULL,
           'instructionsAr', NULL,
           'logoUrl', NULL,
           'feeType', 'NONE',
           'feeValue', '0.00',
           'feeAmount', '0.00',
           'currency', o."currency",
           'requiresTransferProof', false,
           'autoMarkPaidOnDelivery', (o."paymentMethod" = 'CASH_ON_DELIVERY'),
           'snapshotAt', to_char(o."placedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
       )
 WHERE o."paymentMethodSnapshot" IS NULL;

-- Backfill historical payments from parent order snapshot when method matches, or legacy mapping
UPDATE "payments" p
   SET "paymentMethodId" = CASE WHEN p."method" = o."paymentMethod" THEN o."paymentMethodId" ELSE NULL END,
       "paymentMethodSnapshot" = CASE
           WHEN p."method" = o."paymentMethod" AND o."paymentMethodSnapshot" IS NOT NULL THEN o."paymentMethodSnapshot"
           ELSE jsonb_build_object(
               'paymentMethodId', NULL,
               'code', lower(replace(p."method"::text, '_', '-')),
               'type', CASE p."method"
                   WHEN 'CASH_ON_DELIVERY' THEN 'CASH'
                   WHEN 'CREDIT_CARD' THEN 'CARD'
                   WHEN 'APPLE_PAY' THEN 'CARD'
                   WHEN 'BANK_TRANSFER' THEN 'BANK_TRANSFER'
                   ELSE 'CUSTOM'
               END,
               'nameEn', CASE p."method"
                   WHEN 'CASH_ON_DELIVERY' THEN 'Cash on Delivery'
                   WHEN 'CREDIT_CARD' THEN 'Credit Card'
                   WHEN 'APPLE_PAY' THEN 'Apple Pay'
                   WHEN 'BANK_TRANSFER' THEN 'Bank Transfer'
                   WHEN 'TABBY' THEN 'Tabby'
                   WHEN 'TAMARA' THEN 'Tamara'
                   ELSE p."method"::text
               END,
               'nameAr', CASE p."method"
                   WHEN 'CASH_ON_DELIVERY' THEN 'الدفع عند الاستلام'
                   WHEN 'CREDIT_CARD' THEN 'بطاقة ائتمانية'
                   WHEN 'APPLE_PAY' THEN 'Apple Pay'
                   WHEN 'BANK_TRANSFER' THEN 'تحويل بنكي'
                   WHEN 'TABBY' THEN 'تابي'
                   WHEN 'TAMARA' THEN 'تمارا'
                   ELSE p."method"::text
               END,
               'providerNameEn', NULL,
               'providerNameAr', NULL,
               'beneficiaryName', NULL,
               'accountIdentifier', NULL,
               'accountNumber', NULL,
               'iban', NULL,
               'walletNumber', NULL,
               'phoneNumber', NULL,
               'transferDetailsEn', NULL,
               'transferDetailsAr', NULL,
               'instructionsEn', NULL,
               'instructionsAr', NULL,
               'logoUrl', NULL,
               'feeType', 'NONE',
               'feeValue', '0.00',
               'feeAmount', '0.00',
               'currency', p."currency",
               'requiresTransferProof', false,
               'autoMarkPaidOnDelivery', (p."method" = 'CASH_ON_DELIVERY'),
               'snapshotAt', to_char(p."processedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
           )
       END
  FROM "orders" o
 WHERE p."orderId" = o."id"
   AND p."paymentMethodSnapshot" IS NULL;

-- ---------------------------------------------------------------------------------------------
-- RBAC Permissions: dynamic payment methods management
-- ---------------------------------------------------------------------------------------------
INSERT INTO "permissions" ("id", "slug", "module", "action", "description")
VALUES
  (gen_random_uuid()::text, 'payment_methods:view', 'payment_methods', 'view', 'view payment_methods'),
  (gen_random_uuid()::text, 'payment_methods:create', 'payment_methods', 'create', 'create payment_methods'),
  (gen_random_uuid()::text, 'payment_methods:update', 'payment_methods', 'update', 'update payment_methods'),
  (gen_random_uuid()::text, 'payment_methods:delete', 'payment_methods', 'delete', 'delete payment_methods')
ON CONFLICT ("slug") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId", "createdAt")
SELECT gen_random_uuid()::text, rp."roleId", np."id", CURRENT_TIMESTAMP
  FROM "role_permissions" rp
  JOIN "permissions" sp ON sp."id" = rp."permissionId"
  JOIN "permissions" np ON np."slug" IN (
    CASE WHEN sp."slug" IN ('settings:view', 'payments:view') THEN 'payment_methods:view' END,
    CASE WHEN sp."slug" = 'settings:update' THEN 'payment_methods:create' END,
    CASE WHEN sp."slug" = 'settings:update' THEN 'payment_methods:update' END,
    CASE WHEN sp."slug" = 'settings:update' THEN 'payment_methods:delete' END
  )
 WHERE sp."slug" IN ('settings:view', 'payments:view', 'settings:update')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
