-- Keep guest storefront session identity separate from real customer phone numbers.
-- Non-destructive: existing phone values and "customers_phone_key" are preserved;
-- PostgreSQL allows multiple NULL values under a unique index while enforcing uniqueness for non-NULL phones.
ALTER TABLE "customers" ALTER COLUMN "phone" DROP NOT NULL;
ALTER TABLE "customers" ADD COLUMN "guestSessionId" TEXT;
CREATE UNIQUE INDEX "customers_guestSessionId_key" ON "customers"("guestSessionId");
