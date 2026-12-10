-- 014: MAS MCP catalog foundation (customers, products, repositories, vault, scans, MCP tool inventory, tenant scopes).
-- Additive only. audit_logs gains nullable columns and an append-only trigger.

-- AlterTable
ALTER TABLE "audit_logs" ADD COLUMN     "correlation_id" TEXT,
ADD COLUMN     "customer_id" TEXT,
ADD COLUMN     "entity_type" TEXT NOT NULL DEFAULT 'activity';

-- CreateTable
CREATE TABLE "user_customer_scopes" (
    "user_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_customer_scopes_pkey" PRIMARY KEY ("user_id","customer_id")
);

-- CreateTable
CREATE TABLE "mcp_tool_records" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "repository_id" TEXT NOT NULL,
    "tool_name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "risk_tier" TEXT NOT NULL,
    "lifecycle_status" TEXT NOT NULL DEFAULT 'draft',
    "template_version" TEXT,
    "source_file_path" TEXT NOT NULL,
    "contract_compliance_json" JSONB NOT NULL DEFAULT '{}',
    "is_compliant" BOOLEAN NOT NULL DEFAULT false,
    "pr_url" TEXT,
    "approved_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" TEXT,

    CONSTRAINT "mcp_tool_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customers" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" TEXT,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "stack_type" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" TEXT,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "repositories" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "repo_role" TEXT NOT NULL,
    "git_url" TEXT NOT NULL,
    "production_branch" TEXT NOT NULL DEFAULT 'master',
    "integration_branch" TEXT NOT NULL DEFAULT 'testing',
    "allowed_paths" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "forbidden_paths" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "secret_ref_id" TEXT,
    "last_scanned_commit_sha" TEXT,
    "last_scanned_file_count" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" TEXT,

    CONSTRAINT "repositories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "repo_scan_snapshots" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "repository_id" TEXT NOT NULL,
    "commit_sha" TEXT,
    "branch" TEXT NOT NULL,
    "scanned_file_count" INTEGER NOT NULL DEFAULT 0,
    "discovered_endpoints_json" JSONB NOT NULL DEFAULT '[]',
    "discovered_tools_count" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL,
    "diagnostics_json" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "repo_scan_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "secret_references" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "provider_type" TEXT NOT NULL,
    "secret_key_path" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'active',
    "last_rotated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" TEXT,

    CONSTRAINT "secret_references_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "secret_versions" (
    "id" TEXT NOT NULL,
    "secret_ref_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "ciphertext" BYTEA NOT NULL,
    "iv" BYTEA NOT NULL,
    "auth_tag" BYTEA NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "secret_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_customer_scopes_customer_id_idx" ON "user_customer_scopes"("customer_id");

-- CreateIndex
CREATE INDEX "mcp_tool_records_customer_id_deleted_at_lifecycle_status_idx" ON "mcp_tool_records"("customer_id", "deleted_at", "lifecycle_status");

-- CreateIndex
CREATE INDEX "mcp_tool_records_repository_id_idx" ON "mcp_tool_records"("repository_id");

-- CreateIndex
CREATE INDEX "customers_deleted_at_display_name_idx" ON "customers"("deleted_at", "display_name");

-- CreateIndex
CREATE INDEX "products_customer_id_deleted_at_idx" ON "products"("customer_id", "deleted_at");

-- CreateIndex
CREATE INDEX "repositories_customer_id_deleted_at_created_at_idx" ON "repositories"("customer_id", "deleted_at", "created_at");

-- CreateIndex
CREATE INDEX "repositories_product_id_idx" ON "repositories"("product_id");

-- CreateIndex
CREATE INDEX "repositories_secret_ref_id_idx" ON "repositories"("secret_ref_id");

-- CreateIndex
CREATE INDEX "repo_scan_snapshots_repository_id_created_at_idx" ON "repo_scan_snapshots"("repository_id", "created_at");

-- CreateIndex
CREATE INDEX "repo_scan_snapshots_customer_id_idx" ON "repo_scan_snapshots"("customer_id");

-- CreateIndex
CREATE INDEX "secret_references_customer_id_deleted_at_name_idx" ON "secret_references"("customer_id", "deleted_at", "name");

-- CreateIndex
CREATE UNIQUE INDEX "secret_versions_secret_ref_id_version_key" ON "secret_versions"("secret_ref_id", "version");

-- CreateIndex
CREATE INDEX "audit_logs_at_idx" ON "audit_logs"("at");

-- CreateIndex
CREATE INDEX "audit_logs_customer_id_at_idx" ON "audit_logs"("customer_id", "at");

-- CreateIndex
CREATE INDEX "audit_logs_action_at_idx" ON "audit_logs"("action", "at");

-- CreateIndex
CREATE INDEX "audit_logs_actor_id_at_idx" ON "audit_logs"("actor_id", "at");

-- AddForeignKey
ALTER TABLE "user_customer_scopes" ADD CONSTRAINT "user_customer_scopes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_customer_scopes" ADD CONSTRAINT "user_customer_scopes_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mcp_tool_records" ADD CONSTRAINT "mcp_tool_records_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mcp_tool_records" ADD CONSTRAINT "mcp_tool_records_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mcp_tool_records" ADD CONSTRAINT "mcp_tool_records_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "repositories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repositories" ADD CONSTRAINT "repositories_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repositories" ADD CONSTRAINT "repositories_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repositories" ADD CONSTRAINT "repositories_secret_ref_id_fkey" FOREIGN KEY ("secret_ref_id") REFERENCES "secret_references"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repo_scan_snapshots" ADD CONSTRAINT "repo_scan_snapshots_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repo_scan_snapshots" ADD CONSTRAINT "repo_scan_snapshots_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "repositories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "secret_references" ADD CONSTRAINT "secret_references_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "secret_versions" ADD CONSTRAINT "secret_versions_secret_ref_id_fkey" FOREIGN KEY ("secret_ref_id") REFERENCES "secret_references"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Live-row uniqueness (soft delete keeps history and allows re-use of deleted values).
CREATE UNIQUE INDEX "customers_slug_live_key" ON "customers"("slug") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "products_customer_slug_live_key" ON "products"("customer_id", "slug") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "repositories_customer_git_url_live_key" ON "repositories"("customer_id", "git_url") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "secret_references_customer_name_live_key" ON "secret_references"("customer_id", "name") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "mcp_tool_records_repository_tool_live_key" ON "mcp_tool_records"("repository_id", "tool_name") WHERE "deleted_at" IS NULL;

-- Append-only audit trail (ISO 27001): UPDATE and DELETE are rejected at the database.
CREATE FUNCTION "audit_logs_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "audit_logs_no_update_delete"
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_append_only"();
