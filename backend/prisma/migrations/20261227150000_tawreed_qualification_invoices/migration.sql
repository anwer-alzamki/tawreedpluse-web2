-- Tawreed Plus Wholesale Customer Qualification & PDF Order Invoices (Additive Only)

CREATE TYPE "WholesaleQualificationStatus" AS ENUM (
    'NEW',
    'QUALIFICATION_PENDING',
    'ELIGIBLE',
    'NOT_ELIGIBLE',
    'SUSPENDED'
);

CREATE TYPE "InvoiceDeliveryStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'SKIPPED');

ALTER TABLE "customers"
    ADD COLUMN IF NOT EXISTS "qualificationStatus" "WholesaleQualificationStatus" NOT NULL DEFAULT 'NEW',
    ADD COLUMN IF NOT EXISTS "isWholesaleBuyer" BOOLEAN,
    ADD COLUMN IF NOT EXISTS "businessName" TEXT,
    ADD COLUMN IF NOT EXISTS "businessAddress" TEXT,
    ADD COLUMN IF NOT EXISTS "qualificationNotes" TEXT,
    ADD COLUMN IF NOT EXISTS "qualifiedAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "qualifiedById" TEXT;

CREATE INDEX IF NOT EXISTS "customers_qualificationStatus_idx" ON "customers"("qualificationStatus");

CREATE TABLE IF NOT EXISTS "order_invoices" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "invoiceNumber" TEXT NOT NULL,
    "storageKey" TEXT,
    "pdfUrl" TEXT,
    "customerDeliveryStatus" "InvoiceDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "customerExternalMsgId" TEXT,
    "customerAttempts" INTEGER NOT NULL DEFAULT 0,
    "customerLastError" TEXT,
    "customerSentAt" TIMESTAMP(3),
    "adminDeliveryStatus" "InvoiceDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "adminPhone" TEXT,
    "adminExternalMsgId" TEXT,
    "adminAttempts" INTEGER NOT NULL DEFAULT 0,
    "adminLastError" TEXT,
    "adminSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_invoices_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "order_invoices_orderId_key" ON "order_invoices"("orderId");
CREATE UNIQUE INDEX IF NOT EXISTS "order_invoices_invoiceNumber_key" ON "order_invoices"("invoiceNumber");
CREATE INDEX IF NOT EXISTS "order_invoices_customerDeliveryStatus_idx" ON "order_invoices"("customerDeliveryStatus");
CREATE INDEX IF NOT EXISTS "order_invoices_adminDeliveryStatus_idx" ON "order_invoices"("adminDeliveryStatus");

ALTER TABLE "order_invoices"
    ADD CONSTRAINT "order_invoices_orderId_fkey"
    FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
