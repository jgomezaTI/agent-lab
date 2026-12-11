-- 014 review hardening. Additive only.

-- B1: a vault credential is bound to one git host; the scanner refuses any other host.
ALTER TABLE "secret_references" ADD COLUMN "allowed_host" TEXT;
UPDATE "secret_references" SET "allowed_host" = 'github.com' WHERE "provider_type" = 'github_pat';

-- L4: TRUNCATE bypasses row triggers, so reject it with a statement trigger too.
CREATE TRIGGER "audit_logs_no_truncate"
  BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION "audit_logs_append_only"();
