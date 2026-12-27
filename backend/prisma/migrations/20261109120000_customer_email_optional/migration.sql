-- Customer e-mail becomes optional (phone is the primary identifier).
-- Non-destructive: existing e-mail values and the unique index "customers_email_key" are kept;
-- the unique index still rejects duplicate non-NULL e-mails while allowing many NULLs.
ALTER TABLE "customers" ALTER COLUMN "email" DROP NOT NULL;
