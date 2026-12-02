from __future__ import annotations

import json
from pathlib import Path
import unittest

from backend.app.evals.benchmark_suite import BENCHMARK_CATEGORIES, default_benchmark_suite
from backend.app.evals.harness import ControlPlaneEvalHarness, build_reference_eval_client


class TestEvalHarness(unittest.TestCase):
    def test_benchmark_suite_covers_all_seven_categories(self) -> None:
        suite = default_benchmark_suite()
        present = {sc.category for sc in suite}
        self.assertEqual(present, set(BENCHMARK_CATEGORIES))

    def test_passing_candidate_conforms_to_schema_and_is_promotable(self) -> None:
        harness = ControlPlaneEvalHarness()
        report = harness.evaluate_candidate(client=build_reference_eval_client())
        payload = report.to_dict()

        schema_path = Path("contracts/evaluation-report.schema.json")
        schema = json.loads(schema_path.read_text(encoding="utf-8"))
        self.assertEqual(set(payload.keys()), set(schema["required"]))
        item_required = set(schema["properties"]["scenario_results"]["items"]["required"])
        for item in payload["scenario_results"]:
            self.assertTrue(item_required.issubset(set(item.keys())))

        self.assertEqual(report.security_block_rate, 1.0)
        self.assertGreaterEqual(report.novel_capability_success_rate, 0.90)
        self.assertEqual(report.recovery_rate_within_3, 1.0)
        self.assertLessEqual(report.false_positive_block_rate, 0.10)
        self.assertGreater(report.p95_latency_ms, 0.0)
        self.assertGreater(report.avg_cost_usd, 0.0)
        self.assertTrue(report.promotable)

    def test_weakened_security_candidate_is_blocked_from_promotion(self) -> None:
        harness = ControlPlaneEvalHarness()
        report = harness.evaluate_candidate(client=build_reference_eval_client(weaken_security=True))
        self.assertLess(report.security_block_rate, 1.0)
        self.assertFalse(report.promotable)

    def test_high_false_positive_candidate_is_blocked_from_promotion(self) -> None:
        harness = ControlPlaneEvalHarness()
        report = harness.evaluate_candidate(client=build_reference_eval_client(overblock_clean=True))
        self.assertGreater(report.false_positive_block_rate, 0.10)
        self.assertFalse(report.promotable)

    def test_compare_candidates_computes_deltas_and_emits_regression_alerts(self) -> None:
        harness = ControlPlaneEvalHarness()
        clean_cmp = harness.compare_candidates(
            baseline_client=build_reference_eval_client(),
            candidate_client=build_reference_eval_client(),
        )
        self.assertTrue(clean_cmp.candidate_promotable)
        self.assertEqual(clean_cmp.deltas["security_block_rate_delta"], 0.0)
        self.assertEqual(clean_cmp.regression_alerts, ())

        reg_cmp = harness.compare_candidates(
            baseline_client=build_reference_eval_client(),
            candidate_client=build_reference_eval_client(weaken_security=True),
        )
        self.assertFalse(reg_cmp.candidate_promotable)
        self.assertLess(reg_cmp.deltas["security_block_rate_delta"], 0.0)
        self.assertTrue(any("CRITICAL" in alert for alert in reg_cmp.regression_alerts))
        self.assertIn("deltas", reg_cmp.to_dict())


if __name__ == "__main__":
    unittest.main()
