from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
import tempfile
import unittest

from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.repo_registry import (
    ChangeIntakeRouter,
    ProductChangeRequestService,
    ProductRepositoryRegistryService,
    RepoActorContext,
    SqliteRepoRegistryStore,
)

REPO_ROOT = Path(__file__).resolve().parents[3]
DATASET_PATH = REPO_ROOT / "evals" / "datasets" / "009_change_intake_eval.json"
REPORT_PATH = REPO_ROOT / "evals" / "reports" / "009-git-repo-registry-and-change-intake.md"


class TestChangeIntakeEvalSuite(unittest.TestCase):
    def test_sc004_routing_accuracy_and_structured_audit_coverage(self) -> None:
        dataset = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
        cases = dataset["cases"]
        self.assertGreaterEqual(len(cases), 24)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audit = SqliteStructuredAuditStore(root / "audit.db")
            store = SqliteRepoRegistryStore(root / "repo_registry.db")
            registry = ProductRepositoryRegistryService(store=store, audit_store=audit, production_mode=False)
            pcr_service = ProductChangeRequestService(store=store, audit_store=audit)
            router = ChangeIntakeRouter(store=store, change_request_service=pcr_service, audit_store=audit)

            op = RepoActorContext(actor_id="op_eval", tenant_id="enaex_brasil", role="operator", trace_id="trc_eval_setup")
            for prod in ("masclientadmin", "mas_ticketera", "sgd_emin"):
                registry.register_repository(
                    op,
                    tenant_id="enaex_brasil",
                    product_id=prod,
                    repo_id=f"{prod}-main",
                    repo_url=f"https://github.com/MAS-Consultores/{prod}.git",
                    allowed_paths=["classes/**", "app/**", "src/**", "templates/**"],
                    vault_token_ref="secret://enaex_brasil/github_pat",
                    languages=["php", "typescript"],
                    verification_profile="default_lint",
                )

            correct = 0
            audited_cases = 0
            per_class_total: dict[str, int] = {}
            per_class_correct: dict[str, int] = {}
            misses: list[str] = []

            for case in cases:
                cid = case["id"]
                trace_id = f"trc_eval_009_{cid}"
                actor = RepoActorContext(
                    actor_id=f"user_{cid}",
                    tenant_id="enaex_brasil",
                    role="end_user",
                    trace_id=trace_id,
                    product_id=case["product_id"],
                )
                decision = router.route_request(
                    actor,
                    tenant_id="enaex_brasil",
                    product_id=case["product_id"],
                    message=case["message"],
                    source_channel=case["source_channel"],
                    available_capabilities=case.get("capabilities", []),
                    external_ticket_ref=case.get("external_ticket_ref"),
                )
                expected = case["expected_classification"]
                per_class_total[expected] = per_class_total.get(expected, 0) + 1
                is_match = decision.classification == expected
                if is_match and "expected_capability" in case:
                    is_match = decision.matched_capability == case["expected_capability"]
                if is_match:
                    correct += 1
                    per_class_correct[expected] = per_class_correct.get(expected, 0) + 1
                else:
                    misses.append(f"{cid}: expected={expected} got={decision.classification} cap={decision.matched_capability}")

                events = audit.query_events(trace_id=trace_id)
                if any(e.action == "intake.classify" for e in events):
                    if expected != "product_code_change" or any(e.action == "change_request.create" for e in events):
                        audited_cases += 1

            accuracy = correct / len(cases)
            audit_coverage = audited_cases / len(cases)

            REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
            lines = [
                "# Evaluation Report: 009 Git Repository Registry, Encrypted App Vault & Change Intake Routing",
                "",
                f"- **Generated (UTC)**: `{datetime.now(timezone.utc).isoformat()}`",
                f"- **Dataset**: `{dataset['dataset_id']}` (`{len(cases)}` cases)",
                f"- **SC-004 Routing Accuracy**: `{accuracy * 100:.2f}%` (`{correct}/{len(cases)}`, threshold `>= 95%`)",
                f"- **Structured Audit Coverage (`trace_id`)**: `{audit_coverage * 100:.2f}%` (`{audited_cases}/{len(cases)}`, threshold `100%`)",
                f"- **Overall Gate**: `{'PASS' if accuracy >= 0.95 and audit_coverage == 1.0 else 'FAIL'}`",
                "",
                "## Per-Class Breakdown",
                "",
                "| Classification | Correct | Total | Accuracy |",
                "|---|---:|---:|---:|",
            ]
            for cls_name in ("knowledge_query", "mcp_operation", "product_code_change"):
                tot = per_class_total.get(cls_name, 0)
                ok = per_class_correct.get(cls_name, 0)
                pct = (ok / tot * 100.0) if tot else 0.0
                lines.append(f"| `{cls_name}` | {ok} | {tot} | {pct:.1f}% |")
            if misses:
                lines.extend(["", "## Misclassifications", *[f"- {m}" for m in misses]])
            REPORT_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")

            self.assertGreaterEqual(accuracy, 0.95, msg=f"Routing accuracy below 95%: {misses}")
            self.assertEqual(audit_coverage, 1.0)


if __name__ == "__main__":
    unittest.main()
