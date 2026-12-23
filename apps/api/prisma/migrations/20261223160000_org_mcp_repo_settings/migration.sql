-- Spec 024: Organization MCP repository defaults & single active (product_id, repo_role) uniqueness.
-- Purely additive forward-only migration (safe on populated tables).

ALTER TABLE "customers"
  ADD COLUMN "mcp_github_owner" TEXT,
  ADD COLUMN "mcp_template_repo" TEXT,
  ADD COLUMN "mcp_production_branch" TEXT NOT NULL DEFAULT 'master',
  ADD COLUMN "mcp_integration_branch" TEXT NOT NULL DEFAULT 'testing',
  ADD COLUMN "mcp_secret_ref_id" TEXT;

CREATE INDEX "customers_mcp_secret_ref_id_idx" ON "customers"("mcp_secret_ref_id");

ALTER TABLE "customers"
  ADD CONSTRAINT "customers_mcp_secret_ref_id_fkey"
  FOREIGN KEY ("mcp_secret_ref_id")
  REFERENCES "secret_references"("id")
  ON DELETE SET NULL
  ON UPDATE CASCADE;

-- mas:allow-destructive spec 024 fail-fast partial unique index on active (product_id, repo_role); pre-existing duplicate active rows must be reconciled manually before deploy
CREATE UNIQUE INDEX "repositories_active_product_role_key"
  ON "repositories"("product_id", "repo_role")
  WHERE "deleted_at" IS NULL;
