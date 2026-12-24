-- CreateTable
CREATE TABLE "mcp_repo_provisioning_jobs" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "requested_by" TEXT NOT NULL,
    "github_owner" TEXT NOT NULL,
    "repo_name" TEXT NOT NULL,
    "template_mode" TEXT NOT NULL,
    "template_repo" TEXT,
    "production_branch" TEXT NOT NULL DEFAULT 'master',
    "integration_branch" TEXT NOT NULL DEFAULT 'testing',
    "secret_ref_id" TEXT,
    "status" TEXT NOT NULL,
    "repository_id" TEXT,
    "remote_repo_url" TEXT,
    "error_code" TEXT,
    "correlation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "mcp_repo_provisioning_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "mcp_repo_provisioning_jobs_customer_id_created_at_idx" ON "mcp_repo_provisioning_jobs"("customer_id", "created_at");

-- CreateIndex
CREATE INDEX "mcp_repo_provisioning_jobs_product_id_created_at_idx" ON "mcp_repo_provisioning_jobs"("product_id", "created_at");

-- CreateIndex
CREATE INDEX "mcp_repo_provisioning_jobs_secret_ref_id_status_idx" ON "mcp_repo_provisioning_jobs"("secret_ref_id", "status");

-- CreateIndex (single-flight lock per product while status = 'provisioning')
CREATE UNIQUE INDEX "mcp_repo_provisioning_jobs_active_product_key"
    ON "mcp_repo_provisioning_jobs"("product_id")
    WHERE "status" = 'provisioning';

-- AddForeignKey
ALTER TABLE "mcp_repo_provisioning_jobs" ADD CONSTRAINT "mcp_repo_provisioning_jobs_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mcp_repo_provisioning_jobs" ADD CONSTRAINT "mcp_repo_provisioning_jobs_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mcp_repo_provisioning_jobs" ADD CONSTRAINT "mcp_repo_provisioning_jobs_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "repositories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mcp_repo_provisioning_jobs" ADD CONSTRAINT "mcp_repo_provisioning_jobs_secret_ref_id_fkey" FOREIGN KEY ("secret_ref_id") REFERENCES "secret_references"("id") ON DELETE SET NULL ON UPDATE CASCADE;
