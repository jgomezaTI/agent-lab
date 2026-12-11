-- 015 review round 2. Additive only.

-- M7: a proposal with an open PR no longer holds the (repository, tool) slot, so the tool can be
-- iterated after QA. The service still refuses a second proposal while one is in flight
-- (queued, generating, pending_approval, approved, publishing).
DROP INDEX "change_proposals_repository_tool_live_key";
-- mas:allow-destructive the new predicate excludes more rows than the dropped index, so no existing row can collide
CREATE UNIQUE INDEX "change_proposals_repository_tool_live_key" ON "change_proposals"("repository_id", "tool_name")
  WHERE "tool_name" IS NOT NULL AND "deleted_at" IS NULL AND "status" NOT IN ('rejected', 'failed', 'gate_failed', 'pr_open');

-- B8: only the two decisions exist, and TRUNCATE (which skips row triggers) is rejected too.
ALTER TABLE "approval_decisions" ADD CONSTRAINT "approval_decisions_decision_check" CHECK ("decision" IN ('approved', 'rejected'));

CREATE TRIGGER "approval_decisions_no_truncate"
  BEFORE TRUNCATE ON "approval_decisions"
  FOR EACH STATEMENT EXECUTE FUNCTION "governance_append_only"();

CREATE TRIGGER "generated_file_artifacts_no_truncate"
  BEFORE TRUNCATE ON "generated_file_artifacts"
  FOR EACH STATEMENT EXECUTE FUNCTION "governance_append_only"();
