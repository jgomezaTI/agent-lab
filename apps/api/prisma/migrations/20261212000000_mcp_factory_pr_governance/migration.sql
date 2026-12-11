-- 015 MCP tool factory and PR governance. Additive only: new tables and one nullable column.

-- FR-009: the catalog records the feature branch of the PR that registered a generated tool.
ALTER TABLE "mcp_tool_records" ADD COLUMN "feature_branch" TEXT;

CREATE TABLE "change_proposals" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "repository_id" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "tool_name" TEXT,
    "risk_tier" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "base_branch" TEXT NOT NULL,
    "target_branch" TEXT NOT NULL,
    "base_commit_sha" TEXT,
    "feature_branch" TEXT,
    "diff_text" TEXT,
    "contract_report_json" JSONB,
    "validation_report_json" JSONB,
    "error_code" TEXT,
    "pr_number" INTEGER,
    "pr_url" TEXT,
    "correlation_id" TEXT,
    "requested_by_id" TEXT NOT NULL,
    "approved_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" TEXT,

    CONSTRAINT "change_proposals_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "generated_file_artifacts" (
    "id" TEXT NOT NULL,
    "proposal_id" TEXT NOT NULL,
    "file_path" TEXT NOT NULL,
    "change_type" TEXT NOT NULL,
    "lines_added" INTEGER NOT NULL,
    "lines_removed" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "generated_file_artifacts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "approval_decisions" (
    "id" TEXT NOT NULL,
    "proposal_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "decided_by_id" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approval_decisions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "change_proposals_customer_id_deleted_at_status_created_at_idx" ON "change_proposals"("customer_id", "deleted_at", "status", "created_at");
CREATE INDEX "change_proposals_repository_id_idx" ON "change_proposals"("repository_id");
CREATE UNIQUE INDEX "change_proposals_repository_id_feature_branch_key" ON "change_proposals"("repository_id", "feature_branch");
-- Q15-16: one live proposal per (repository, tool); closed proposals do not block a new one.
CREATE UNIQUE INDEX "change_proposals_repository_tool_live_key" ON "change_proposals"("repository_id", "tool_name")
  WHERE "tool_name" IS NOT NULL AND "deleted_at" IS NULL AND "status" NOT IN ('rejected', 'failed', 'gate_failed');
CREATE INDEX "generated_file_artifacts_proposal_id_idx" ON "generated_file_artifacts"("proposal_id");
CREATE INDEX "approval_decisions_proposal_id_idx" ON "approval_decisions"("proposal_id");
CREATE INDEX "approval_decisions_customer_id_created_at_idx" ON "approval_decisions"("customer_id", "created_at");

ALTER TABLE "change_proposals" ADD CONSTRAINT "change_proposals_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "change_proposals" ADD CONSTRAINT "change_proposals_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "change_proposals" ADD CONSTRAINT "change_proposals_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "repositories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "generated_file_artifacts" ADD CONSTRAINT "generated_file_artifacts_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "change_proposals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Approval decisions and file artifacts are immutable evidence (ISO 27001).
CREATE FUNCTION "governance_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "approval_decisions_no_update_delete"
  BEFORE UPDATE OR DELETE ON "approval_decisions"
  FOR EACH ROW EXECUTE FUNCTION "governance_append_only"();

CREATE TRIGGER "generated_file_artifacts_no_update_delete"
  BEFORE UPDATE OR DELETE ON "generated_file_artifacts"
  FOR EACH ROW EXECUTE FUNCTION "governance_append_only"();
