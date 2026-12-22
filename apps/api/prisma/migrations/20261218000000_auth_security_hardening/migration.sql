-- Add absolute refresh family expiry and TOTP MFA columns for auth hardening (Finding 3)
ALTER TABLE "refresh_tokens" ADD COLUMN "family_expires_at" TIMESTAMP(3);
UPDATE "refresh_tokens" SET "family_expires_at" = "expires_at" WHERE "family_expires_at" IS NULL;
ALTER TABLE "refresh_tokens" ALTER COLUMN "family_expires_at" SET NOT NULL;

ALTER TABLE "users" ADD COLUMN "totp_secret" TEXT;
ALTER TABLE "users" ADD COLUMN "totp_enabled" BOOLEAN NOT NULL DEFAULT false;
