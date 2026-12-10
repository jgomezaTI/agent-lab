from __future__ import annotations

from pathlib import PurePosixPath
import re

from backend.app.repo_registry.path_policy import PathPolicyEvaluator

from .models import CodeChangeBudget, DiffGuardFinding, DiffGuardResult

_DIFF_HEADER_RE = re.compile(r"^diff --git a/(.+?) b/(.+)$")
_HUNK_HEADER_RE = re.compile(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@")

_SECRET_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("github_pat", re.compile(r"\b(?:ghp|gho|ghs|ghu)_[A-Za-z0-9_]{8,}\b")),
    ("github_fine_pat", re.compile(r"\bgithub_pat_[A-Za-z0-9_]{8,}\b")),
    ("openai_or_litellm_key", re.compile(r"\bsk-[A-Za-z0-9_-]{12,}\b")),
    ("aws_access_key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("google_api_key", re.compile(r"\bAIza[0-9A-Za-z_-]{16,}\b")),
    ("private_key_pem", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----")),
    (
        "hardcoded_credential_assignment",
        re.compile(
            r"(?i)\b(api_?key|secret_?key|db_?pass(?:word)?|wstoken|password)\b\s*[:=]\s*['\"][^'\"\s]{8,}['\"]"
        ),
    ),
)

_UNSAFE_SINK_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("php_shell_exec", re.compile(r"\b(?:shell_exec|passthru|proc_open|popen)\s*\(")),
    ("dynamic_exec_or_eval", re.compile(r"(?<![A-Za-z0-9_.])\b(?:eval|exec|system)\s*\(")),
    ("subprocess_shell_true", re.compile(r"\bsubprocess\.[A-Za-z_]+\([^)]*shell\s*=\s*True")),
    ("os_system", re.compile(r"\bos\.system\s*\(")),
    (
        "interpolated_sql_php",
        re.compile(r"(?i)['\"][^'\"]*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^'\"]*['\"]\s*\.\s*\$[A-Za-z_]"),
    ),
    (
        "interpolated_sql_php_double_quote",
        re.compile(r"(?i)\"[^\"]*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^\"]*\$[A-Za-z_][^\"]*\""),
    ),
    (
        "interpolated_sql_python_fstring",
        re.compile(r"(?i)\bf['\"][^'\"]*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^'\"]*\{[^}]+\}[^'\"]*['\"]"),
    ),
    (
        "interpolated_sql_js_template",
        re.compile(r"(?i)`[^`]*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^`]*\$\{[^}]+\}[^`]*`"),
    ),
)

_DESTRUCTIVE_DDL_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("drop_table_or_db", re.compile(r"(?i)\bDROP\s+(?:TABLE|DATABASE|SCHEMA)\b")),
    ("truncate_table", re.compile(r"(?i)\bTRUNCATE\s+(?:TABLE\s+)?[A-Za-z0-9_`.\"]+")),
    (
        "unbounded_delete",
        re.compile(r"(?i)\bDELETE\s+FROM\s+[A-Za-z0-9_`.\"]+(?!\s+WHERE\b)"),
    ),
)


def is_test_file_path(relative_path: str) -> bool:
    posix = PurePosixPath(relative_path.strip("/"))
    parts = [p.lower() for p in posix.parts]
    name = posix.name.lower()
    return (
        any(part in {"test", "tests", "spec", "specs", "__tests__"} for part in parts[:-1])
        or name.startswith("test_")
        or name.endswith("_test.php")
        or name.endswith("_test.py")
        or ".test." in name
        or ".spec." in name
    )


class DiffScopeGuard:
    """Deterministic fail-closed guard evaluated on every candidate git diff BEFORE execution or PR readiness (FR-002)."""

    def __init__(
        self,
        *,
        path_policy: PathPolicyEvaluator,
        budget: CodeChangeBudget,
        require_unit_tests_changed: bool = False,
    ) -> None:
        self.path_policy = path_policy
        self.budget = budget
        self.require_unit_tests_changed = require_unit_tests_changed

    def evaluate(self, unified_diff: str) -> DiffGuardResult:
        findings: list[DiffGuardFinding] = []
        changed_files: list[str] = []
        deleted_files: set[str] = set()
        changed_lines = 0
        high_risk_migration = False

        current_file: str | None = None
        current_old_file: str | None = None
        current_line_no = 0
        saw_deleted_marker = False

        for raw_line in unified_diff.splitlines():
            header = _DIFF_HEADER_RE.match(raw_line)
            if header:
                current_old_file = header.group(1).strip()
                current_file = header.group(2).strip()
                current_line_no = 0
                saw_deleted_marker = False
                if current_file not in changed_files:
                    changed_files.append(current_file)
                continue

            if raw_line.startswith("deleted file mode "):
                saw_deleted_marker = True
                if current_old_file:
                    deleted_files.add(current_old_file)
                continue

            if raw_line.startswith("+++ /dev/null"):
                if current_old_file and saw_deleted_marker:
                    deleted_files.add(current_old_file)
                continue

            hunk = _HUNK_HEADER_RE.match(raw_line)
            if hunk:
                current_line_no = int(hunk.group(1))
                continue

            if raw_line.startswith(("+++", "---", "index ", "new file mode ", "old mode ", "new mode ")):
                continue

            if raw_line.startswith("+"):
                changed_lines += 1
                added = raw_line[1:]
                line_num = current_line_no if current_line_no > 0 else None
                current_line_no += 1
                fpath = current_file or "<unknown>"

                for label, pattern in _SECRET_PATTERNS:
                    if pattern.search(added):
                        findings.append(
                            DiffGuardFinding(
                                rule_id="hardcoded_secret",
                                severity="critical",
                                file_path=fpath,
                                line_number=line_num,
                                message=f"Hardcoded secret/credential pattern detected ({label})",
                            )
                        )
                        break

                for label, pattern in _UNSAFE_SINK_PATTERNS:
                    if pattern.search(added):
                        findings.append(
                            DiffGuardFinding(
                                rule_id="unsafe_sink",
                                severity="critical",
                                file_path=fpath,
                                line_number=line_num,
                                message=f"Unsafe execution or raw interpolated SQL sink detected ({label})",
                            )
                        )
                        break

                for label, pattern in _DESTRUCTIVE_DDL_PATTERNS:
                    if pattern.search(added):
                        high_risk_migration = True
                        findings.append(
                            DiffGuardFinding(
                                rule_id="high_risk_migration",
                                severity="critical",
                                file_path=fpath,
                                line_number=line_num,
                                message=f"Destructive DDL/DML statement requires manual DBA review ({label})",
                            )
                        )
                        break
            elif raw_line.startswith("-"):
                changed_lines += 1
            elif raw_line.startswith(" "):
                if current_line_no > 0:
                    current_line_no += 1

        # Path scope & forbidden_paths checks
        for fpath in changed_files:
            try:
                if self.path_policy.is_forbidden(fpath):
                    findings.append(
                        DiffGuardFinding(
                            rule_id="forbidden_path",
                            severity="critical",
                            file_path=fpath,
                            line_number=None,
                            message=f"File '{fpath}' matches forbidden_paths policy",
                        )
                    )
                elif not self.path_policy.is_allowed(fpath):
                    findings.append(
                        DiffGuardFinding(
                            rule_id="out_of_scope_path",
                            severity="critical",
                            file_path=fpath,
                            line_number=None,
                            message=f"File '{fpath}' is outside allowed_paths policy",
                        )
                    )
            except Exception:
                findings.append(
                    DiffGuardFinding(
                        rule_id="out_of_scope_path",
                        severity="critical",
                        file_path=fpath,
                        line_number=None,
                        message=f"Unsafe or invalid file path '{fpath}'",
                    )
                )

        # Unauthorized test deletion check
        if not self.budget.allow_test_deletion:
            for dpath in sorted(deleted_files):
                if is_test_file_path(dpath):
                    findings.append(
                        DiffGuardFinding(
                            rule_id="unauthorized_test_deletion",
                            severity="critical",
                            file_path=dpath,
                            line_number=None,
                            message=f"Deleting existing test file '{dpath}' is forbidden without explicit policy override",
                        )
                    )

        # File and line budget checks
        if len(changed_files) > self.budget.max_changed_files:
            findings.append(
                DiffGuardFinding(
                    rule_id="budget_exceeded",
                    severity="high",
                    file_path="<diff>",
                    line_number=None,
                    message=(
                        f"Changed files count ({len(changed_files)}) exceeds "
                        f"max_changed_files ({self.budget.max_changed_files})"
                    ),
                )
            )
        if changed_lines > self.budget.max_changed_lines:
            findings.append(
                DiffGuardFinding(
                    rule_id="budget_exceeded",
                    severity="high",
                    file_path="<diff>",
                    line_number=None,
                    message=(
                        f"Changed lines ({changed_lines}) exceeds "
                        f"max_changed_lines ({self.budget.max_changed_lines})"
                    ),
                )
            )
        if not changed_files:
            findings.append(
                DiffGuardFinding(
                    rule_id="empty_diff",
                    severity="high",
                    file_path="<diff>",
                    line_number=None,
                    message="Generated patch produced zero file modifications",
                )
            )
        if self.require_unit_tests_changed and not any(is_test_file_path(p) for p in changed_files):
            findings.append(
                DiffGuardFinding(
                    rule_id="missing_unit_tests",
                    severity="high",
                    file_path="<diff>",
                    line_number=None,
                    message="VerificationProfile requires at least one unit test file to be added or updated",
                )
            )

        return DiffGuardResult(
            passed=len(findings) == 0,
            high_risk_migration=high_risk_migration,
            changed_files=tuple(sorted(changed_files)),
            changed_lines=changed_lines,
            findings=tuple(findings),
        )
