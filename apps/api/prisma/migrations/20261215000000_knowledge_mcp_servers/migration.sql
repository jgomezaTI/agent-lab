-- 017 knowledge MCP control plane. Additive only: one new table (no change to existing columns).
-- CreateTable
CREATE TABLE "knowledge_mcp_servers" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "base_url" TEXT NOT NULL,
    "bearer_secret_ref_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'non_compliant',
    "last_sync_status" TEXT NOT NULL DEFAULT 'failed',
    "last_error_code" TEXT,
    "corpus_version_hash" TEXT,
    "document_count" INTEGER NOT NULL DEFAULT 0,
    "quarantined_count" INTEGER NOT NULL DEFAULT 0,
    "tool_names" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "checks" JSONB NOT NULL DEFAULT '[]',
    "last_synced_at" TIMESTAMP(3),
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" TEXT,

    CONSTRAINT "knowledge_mcp_servers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "knowledge_mcp_servers_customer_id_deleted_at_created_at_idx" ON "knowledge_mcp_servers"("customer_id", "deleted_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_mcp_servers_customer_id_client_id_key" ON "knowledge_mcp_servers"("customer_id", "client_id");

-- AddForeignKey
ALTER TABLE "knowledge_mcp_servers" ADD CONSTRAINT "knowledge_mcp_servers_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

