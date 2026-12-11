-- 016 Jira webhook intake. Additive only: three new tables (no change to existing columns).

-- CreateTable
CREATE TABLE "jira_connections" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "site_url" TEXT NOT NULL,
    "api_credential_ref_id" TEXT NOT NULL,
    "webhook_secret_ref_id" TEXT NOT NULL,
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" TEXT,

    CONSTRAINT "jira_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jira_routing_rules" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "jira_project_key" TEXT NOT NULL,
    "trigger_label" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "repository_id" TEXT NOT NULL,
    "default_mode" TEXT NOT NULL,
    "auto_open_draft_pr" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" TEXT,

    CONSTRAINT "jira_routing_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jira_webhook_deliveries" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "connection_id" TEXT NOT NULL,
    "delivery_id" TEXT NOT NULL,
    "jira_issue_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'accepted',
    "rule_id" TEXT,
    "proposal_id" TEXT,
    "jira_comment_id" TEXT,
    "error_code" TEXT,
    "correlation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "jira_webhook_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "jira_connections_customer_id_deleted_at_created_at_idx" ON "jira_connections"("customer_id", "deleted_at", "created_at");

-- CreateIndex
CREATE INDEX "jira_routing_rules_customer_id_deleted_at_created_at_idx" ON "jira_routing_rules"("customer_id", "deleted_at", "created_at");

-- CreateIndex
CREATE INDEX "jira_webhook_deliveries_customer_id_created_at_idx" ON "jira_webhook_deliveries"("customer_id", "created_at");

-- CreateIndex
CREATE INDEX "jira_webhook_deliveries_status_updated_at_idx" ON "jira_webhook_deliveries"("status", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "jira_webhook_deliveries_customer_id_jira_issue_key_delivery_key" ON "jira_webhook_deliveries"("customer_id", "jira_issue_key", "delivery_id");

-- AddForeignKey
ALTER TABLE "jira_connections" ADD CONSTRAINT "jira_connections_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jira_routing_rules" ADD CONSTRAINT "jira_routing_rules_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jira_webhook_deliveries" ADD CONSTRAINT "jira_webhook_deliveries_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Q16-01: one live Jira connection per customer.
CREATE UNIQUE INDEX "jira_connections_live_customer_key" ON "jira_connections"("customer_id") WHERE "deleted_at" IS NULL;

-- Q16-05: one live rule per (customer, project, label).
CREATE UNIQUE INDEX "jira_routing_rules_live_match_key" ON "jira_routing_rules"("customer_id", "jira_project_key", "trigger_label") WHERE "deleted_at" IS NULL;
