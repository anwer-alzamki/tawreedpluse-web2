-- Persistent Database Upload Store (Serverless Fallback)
--
-- Additive only: creates the `stored_uploads` table so file uploads (payment method logos,
-- banners, product images, receipts) persist across serverless cold starts (e.g. Vercel)
-- even when S3/Neon Object Storage environment variables are not configured.

CREATE TABLE IF NOT EXISTS "stored_uploads" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stored_uploads_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stored_uploads_size_non_negative" CHECK ("size" >= 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "stored_uploads_key_key" ON "stored_uploads"("key");
CREATE INDEX IF NOT EXISTS "stored_uploads_createdAt_idx" ON "stored_uploads"("createdAt");
