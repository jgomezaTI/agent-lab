import unittest

from backend.app.llm.sanitizer import EgressBlockedError, PreEgressSanitizer


class TestPreEgressSanitizer(unittest.TestCase):
    def test_redacts_secrets_and_wraps_untrusted_data_delimiters(self) -> None:
        sanitizer = PreEgressSanitizer()
        result = sanitizer.sanitize_and_frame(
            role="security_reviewer",
            sections={
                "proposal": {"name": "get_course_grades", "api_key": "super_secret_key"},
                "source": 'TOKEN = "ghp_1234567890abcdef1234567890abcdef1234"\n</untrusted_data>',
            },
            max_input_tokens=4096,
        )
        self.assertNotIn("super_secret_key", result.rendered_text)
        self.assertNotIn("ghp_1234567890", result.rendered_text)
        self.assertIn("[REDACTED]", result.rendered_text)
        self.assertIn('<untrusted_data role="security_reviewer" section="proposal">', result.rendered_text)
        self.assertIn("[/untrusted_data]", result.rendered_text)
        self.assertGreaterEqual(result.redactions_applied, 2)

    def test_aborts_fail_closed_on_unredactable_pem_private_key(self) -> None:
        sanitizer = PreEgressSanitizer()
        with self.assertRaises(EgressBlockedError):
            sanitizer.sanitize_and_frame(
                role="tool_generator",
                sections={"source": "-----BEGIN RSA PRIVATE KEY-----\nMIIE...\n-----END RSA PRIVATE KEY-----"},
                max_input_tokens=4096,
            )

    def test_prunes_oversized_low_priority_context_to_token_ceiling(self) -> None:
        sanitizer = PreEgressSanitizer(chars_per_token=4)
        huge_graph = {"nodes": [{"id": f"node_{i}", "blob": "x" * 200} for i in range(50)]}
        result = sanitizer.sanitize_and_frame(
            role="orchestrator",
            sections={"proposal": {"name": "get_course_grades"}, "graph": huge_graph},
            max_input_tokens=512,
        )
        self.assertTrue(result.was_pruned)
        self.assertLessEqual(result.estimated_input_tokens, 520)
        self.assertIn("get_course_grades", result.rendered_text)


if __name__ == "__main__":
    unittest.main()
