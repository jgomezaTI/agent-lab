from __future__ import annotations

from dataclasses import replace
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

from backend.app.agents.tool_generator import ToolGeneratorAgent
from backend.app.capabilities.integrity import (
    DeployedToolPackage,
    PackageIntegrityError,
    compute_package_digest,
    stable_prefixed_id,
    verify_deployed_package,
)
from backend.app.capabilities.runtime_store import SlotNotFoundError, SqliteRuntimeStore
from backend.app.orchestration.models import compute_revision_digest
from backend.app.policies.context import RequestContext
from backend.app.provisioning.models import ToolProposal


def make_approved_package(
    *,
    name: str = "get_student_grades",
    version: str = "0.1.0",
    customer_id: str = "cust_alpha",
    product_id: str = "portal_edu",
    environment: str = "local",
    risk_level: str = "read_only",
    lifecycle_state: str = "approved",
    source_code: str | None = None,
    runtime_metadata: dict | None = None,
) -> DeployedToolPackage:
    proposal_id = stable_prefixed_id("prop", [name, customer_id, product_id])
    graph_id = stable_prefixed_id("graph", [product_id, "v1"])
    source_commit = "abc123def456"
    artifact_id = stable_prefixed_id("artifact", [proposal_id, source_commit, graph_id])
    manifest = {
        "name": name,
        "permissions": ["grades:read"],
        "data_sources": [{"interface": "grades_api", "kind": "http_api"}],
        "risk_level": risk_level,
        "input_schema": {
            "type": "object",
            "required": ["course_id"],
            "additionalProperties": False,
            "properties": {
                "course_id": {"type": "string", "minLength": 1},
                "max_items": {"type": "integer", "minimum": 1, "maximum": 100},
                "offset": {"type": "integer", "minimum": 0},
            },
        },
        "output_schema": {
            "type": "object",
            "required": ["customer_id", "course_id", "grades"],
            "additionalProperties": False,
            "properties": {
                "customer_id": {"type": "string"},
                "course_id": {"type": "string"},
                "grades": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": ["course_id", "score"],
                        "properties": {
                            "customer_id": {"type": "string"},
                            "course_id": {"type": "string"},
                            "student_id": {"type": "string"},
                            "score": {"type": "integer"},
                            "comment": {"type": "string"},
                        },
                    },
                },
            },
        },
        "dependencies": [],
    }
    src = source_code or (
        f"def {name}(context, payload, connector, timeout_seconds=5.0):\n"
        f"    rows = connector.fetch_student_grades(\n"
        f"        course_id=payload['course_id'],\n"
        f"        limit=payload.get('max_items', 100),\n"
        f"        offset=payload.get('offset', 0),\n"
        f"    )\n"
        f"    return {{\n"
        f"        'customer_id': context['customer_id'],\n"
        f"        'course_id': payload['course_id'],\n"
        f"        'grades': rows,\n"
        f"    }}\n"
    )
    source_files = {"tool_impl.py": src}
    test_files = {"test_tool_impl.py": "import unittest\n"}
    digest = compute_package_digest(
        proposal_id=proposal_id,
        source_commit=source_commit,
        graph_id=graph_id,
        revision_number=1,
        manifest=manifest,
        source_files=source_files,
        test_files=test_files,
    )
    return DeployedToolPackage(
        package_id=stable_prefixed_id("pkg", [customer_id, product_id, environment, name, version, digest]),
        artifact_id=artifact_id,
        name=name,
        version=version,
        revision_number=1,
        customer_id=customer_id,
        product_id=product_id,
        environment=environment,
        proposal_id=proposal_id,
        graph_id=graph_id,
        source_commit=source_commit,
        package_digest=digest,
        manifest=manifest,
        source_files=source_files,
        test_files=test_files,
        approval_decision={
            "decision_id": "hum_approver_001",
            "run_id": "run_prov_001",
            "artifact_id": artifact_id,
            "revision_number": 1,
            "package_digest": digest,
            "gate_id": "gate_001",
            "decision": "approved",
            "decided_by": "approver_alice",
            "decided_at": "2026-12-03T10:00:00+00:00",
            "rationale": "Verified read-only contract.",
        },
        lifecycle_state=lifecycle_state,
        runtime_metadata=runtime_metadata or {"description": f"Fetch grades ({version})."},
    )


class TestRuntimeIntegrityAndStore(unittest.TestCase):
    def test_valid_package_passes_and_rejects_tampered_unapproved_deprecated_write_and_traversal(self) -> None:
        valid = make_approved_package()
        verify_deployed_package(valid)

        # 1-byte tamper in source_files
        tampered_src = dict(valid.source_files)
        tampered_src["tool_impl.py"] = tampered_src["tool_impl.py"] + " "
        tampered = replace(valid, source_files=tampered_src)
        with self.assertRaises(PackageIntegrityError):
            verify_deployed_package(tampered)

        # Unapproved lifecycle state ('review')
        review_pkg = replace(valid, lifecycle_state="review")
        with self.assertRaises(PackageIntegrityError):
            verify_deployed_package(review_pkg)

        # Deprecated lifecycle state
        deprecated_pkg = replace(valid, lifecycle_state="deprecated")
        with self.assertRaises(PackageIntegrityError):
            verify_deployed_package(deprecated_pkg)

        # Rejected human approval decision
        bad_approval = dict(valid.approval_decision)
        bad_approval["decision"] = "rejected"
        with self.assertRaises(PackageIntegrityError):
            verify_deployed_package(replace(valid, approval_decision=bad_approval))

        # Write risk_level blocked in read-only runtime release
        write_pkg = make_approved_package(risk_level="write")
        with self.assertRaises(PackageIntegrityError):
            verify_deployed_package(write_pkg)

        # Path traversal blocked
        bad_files = {"../escape.py": "print('nope')"}
        bad_digest = compute_package_digest(
            proposal_id=valid.proposal_id,
            source_commit=valid.source_commit,
            graph_id=valid.graph_id,
            revision_number=1,
            manifest=valid.manifest,
            source_files=bad_files,
            test_files=valid.test_files,
        )
        bad_app = dict(valid.approval_decision, package_digest=bad_digest)
        with self.assertRaises(PackageIntegrityError):
            verify_deployed_package(
                replace(valid, source_files=bad_files, package_digest=bad_digest, approval_decision=bad_app)
            )

    def test_sensitive_read_forces_cache_disabled(self) -> None:
        pkg = make_approved_package(
            risk_level="sensitive_read",
            runtime_metadata={"cache_policy": {"enabled": True, "ttl_seconds": 60}},
        )
        verify_deployed_package(pkg)
        enabled, _ = pkg.effective_cache_policy()
        self.assertFalse(enabled)

    def test_cross_boundary_002_artifact_revision_converts_with_intact_digest(self) -> None:
        proposal = ToolProposal(
            proposal_id="prop_grades_001",
            name="get_student_grades",
            description="Read student grades for a specific course.",
            input_schema={
                "type": "object",
                "required": ["course_id"],
                "properties": {
                    "course_id": {"type": "string"},
                    "max_items": {"type": "integer"},
                },
            },
            output_schema={
                "type": "object",
                "required": ["customer_id", "course_id", "grades"],
                "properties": {
                    "customer_id": {"type": "string"},
                    "course_id": {"type": "string"},
                    "grades": {"type": "array"},
                },
            },
            permissions=["grades:read"],
            data_sources=[{"interface": "grades_api", "kind": "http_api"}],
            risk_level="read_only",
            graph_references=["node_grades_svc"],
            provenance={"source_commit": "commit_deadbeef"},
        )
        graph = {"graph_id": "graph_portal_edu_1", "nodes": [{"id": "node_grades_svc"}]}
        generator = ToolGeneratorAgent()
        revision = generator.generate(
            proposal=proposal,
            graph=graph,
            source_commit="commit_deadbeef",
            revision_number=1,
        )
        # Confirm 002/003 digest matches standalone 004 digest identically
        expected_002_digest = compute_revision_digest(
            proposal_id=revision.proposal_id,
            source_commit=revision.source_commit,
            graph_id=revision.graph_id,
            revision_number=revision.revision_number,
            manifest=revision.manifest,
            source_files=revision.source_files,
            test_files=revision.test_files,
        )
        computed_004_digest = compute_package_digest(
            proposal_id=revision.proposal_id,
            source_commit=revision.source_commit,
            graph_id=revision.graph_id,
            revision_number=revision.revision_number,
            manifest=revision.manifest,
            source_files=revision.source_files,
            test_files=revision.test_files,
        )
        self.assertEqual(expected_002_digest, computed_004_digest)
        self.assertEqual(revision.package_digest, computed_004_digest)
        self.assertNotIn("description", revision.manifest)

        # Convert without mutating manifest, passing description & cache_policy via non-hashed runtime_metadata
        deployed = DeployedToolPackage(
            package_id=stable_prefixed_id("pkg", [revision.artifact_id, "0.1.0"]),
            artifact_id=revision.artifact_id,
            name=revision.manifest["name"],
            version=revision.artifact_version,
            revision_number=revision.revision_number,
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="local",
            proposal_id=revision.proposal_id,
            graph_id=revision.graph_id,
            source_commit=revision.source_commit,
            package_digest=revision.package_digest,
            manifest=revision.manifest,
            source_files=revision.source_files,
            test_files=revision.test_files,
            approval_decision={
                "decision_id": "hum_002_match",
                "run_id": "run_002_match",
                "artifact_id": revision.artifact_id,
                "revision_number": revision.revision_number,
                "package_digest": revision.package_digest,
                "gate_id": "gate_002_match",
                "decision": "approved",
                "decided_by": "approver_bob",
                "decided_at": "2026-12-03T11:00:00+00:00",
            },
            lifecycle_state="approved",
            runtime_metadata={
                "description": proposal.description,
                "cache_policy": {"enabled": True, "ttl_seconds": 30},
            },
        )
        verify_deployed_package(deployed)
        desc = deployed.to_descriptor()
        self.assertEqual(desc["description"], proposal.description)
        self.assertTrue(desc["cache_enabled"])

    def test_independent_sqlite_store_cold_reload_atomic_lifecycle_and_tamper_detection(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "runtime.db"
            store = SqliteRuntimeStore(db_path)

            pkg_v1 = make_approved_package(version="0.1.0")
            pkg_v2 = make_approved_package(
                version="0.2.0",
                source_code=pkg_v1.source_files["tool_impl.py"] + "\n# v2\n",
            )

            res1 = store.activate_package(
                pkg_v1,
                actor_id="operator_one",
                actor_roles=("runtime_operator",),
                trace_id="trc_act_1",
            )
            self.assertEqual(res1["active_version"], "0.1.0")

            res2 = store.activate_package(
                pkg_v2,
                actor_id="operator_two",
                actor_roles=("approver",),
                trace_id="trc_act_2",
            )
            self.assertEqual(res2["active_version"], "0.2.0")
            self.assertEqual(res2["previous_version"], "0.1.0")
            store.close()

            # Cold-start reopen without any control-plane or source repo access
            reopened = SqliteRuntimeStore(db_path)
            active = reopened.get_active_package(
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="local",
                tool_name="get_student_grades",
            )
            self.assertIsNotNone(active)
            assert active is not None
            self.assertEqual(active.version, "0.2.0")

            # CapabilityRegistry-compatible discover projection
            ctx = RequestContext(
                actor_id="agent_1",
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="local",
                permissions=frozenset({"grades:read"}),
                trace_id="trc_disc",
            )
            compat_entries = reopened.discover(ctx)
            self.assertEqual(len(compat_entries), 1)
            self.assertEqual(compat_entries[0]["name"], "get_student_grades")

            # Immediate revoke by another operator
            rev = reopened.revoke_tool(
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="local",
                tool_name="get_student_grades",
                actor_id="operator_three",
                actor_roles=("runtime_operator",),
                trace_id="trc_rev",
                reason="Emergency regression stop",
            )
            self.assertEqual(rev["status"], "revoked")
            self.assertIsNone(
                reopened.get_active_package(
                    customer_id="cust_alpha",
                    product_id="portal_edu",
                    environment="local",
                    tool_name="get_student_grades",
                )
            )

            # Rollback to previously approved intact 0.1.0
            rb = reopened.rollback_tool(
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="local",
                tool_name="get_student_grades",
                target_version="0.1.0",
                actor_id="operator_four",
                actor_roles=("runtime_operator",),
                trace_id="trc_rb",
                reason="Restore verified 0.1.0",
            )
            self.assertEqual(rb["active_version"], "0.1.0")

            # Deprecate slot
            dep = reopened.deprecate_tool(
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="local",
                tool_name="get_student_grades",
                actor_id="operator_four",
                actor_roles=("approver",),
                trace_id="trc_dep",
                reason="Superseded by v3",
            )
            self.assertEqual(dep["status"], "deprecated")

            events = reopened.list_lifecycle_events(
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="local",
                tool_name="get_student_grades",
            )
            self.assertEqual([e["action"] for e in events], ["activate", "activate", "revoke", "rollback", "deprecate"])
            self.assertEqual(events[2]["actor_id"], "operator_three")

            # Rollback missing version raises SlotNotFoundError
            with self.assertRaises(SlotNotFoundError):
                reopened.rollback_tool(
                    customer_id="cust_alpha",
                    product_id="portal_edu",
                    environment="local",
                    tool_name="get_student_grades",
                    target_version="9.9.9",
                    actor_id="operator_four",
                    actor_roles=("runtime_operator",),
                    trace_id="trc_missing",
                    reason="Nonexistent",
                )

            # Tamper stored package JSON on disk -> rollback must catch digest mismatch!
            raw_conn = sqlite3.connect(str(db_path))
            row = raw_conn.execute(
                "SELECT package_json FROM deployed_tool_packages WHERE version = '0.1.0'"
            ).fetchone()
            tampered_doc = json.loads(row[0])
            tampered_doc["source_files"]["tool_impl.py"] += "\n# evil\n"
            raw_conn.execute(
                "UPDATE deployed_tool_packages SET package_json = ? WHERE version = '0.1.0'",
                (json.dumps(tampered_doc),),
            )
            raw_conn.commit()
            raw_conn.close()

            with self.assertRaises(PackageIntegrityError):
                reopened.rollback_tool(
                    customer_id="cust_alpha",
                    product_id="portal_edu",
                    environment="local",
                    tool_name="get_student_grades",
                    target_version="0.1.0",
                    actor_id="operator_four",
                    actor_roles=("runtime_operator",),
                    trace_id="trc_tamper_rb",
                    reason="Should detect disk tampering",
                )
            reopened.close()


if __name__ == "__main__":
    unittest.main()
