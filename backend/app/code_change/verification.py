from __future__ import annotations

import os
from pathlib import Path
import re
import signal
import subprocess
import time
from typing import Callable, Protocol

from backend.app.audit.events import redact_text

from .models import VerificationProfile, VerificationReport

_SENSITIVE_ENV_FRAGMENTS = (
    "SECRET",
    "TOKEN",
    "KEY",
    "PASS",
    "AUTH",
    "CREDENTIAL",
    "AGENTLAB_",
    "AWS_",
    "GITHUB_",
    "OPENAI_",
    "ANTHROPIC_",
    "GEMINI_",
    "LITELLM_",
    "VAULT_",
    "DATABASE_",
    "DB_",
    "MYSQL_",
    "POSTGRES_",
)


def build_sanitized_sandbox_env() -> dict[str, str]:
    """Construct a minimal subprocess environment stripping all production/host secret variables."""
    safe: dict[str, str] = {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "HOME": "/tmp",
        "TMPDIR": "/tmp",
        "LC_ALL": "C.UTF-8",
        "LANG": "C.UTF-8",
        "PYTHONDONTWRITEBYTECODE": "1",
        "NO_PROXY": "*",
        "HTTP_PROXY": "",
        "HTTPS_PROXY": "",
    }
    # Explicitly verify none of the sensitive fragments leaked
    return {
        k: v
        for k, v in safe.items()
        if not any(frag in k.upper() for frag in _SENSITIVE_ENV_FRAGMENTS)
    }


def _parse_test_counts(output: str, exit_code: int) -> tuple[int, int]:
    ran = re.search(r"Ran\s+(\d+)\s+tests?", output)
    if ran:
        total = int(ran.group(1))
        failed_m = re.search(r"failures=(\d+)", output)
        errors_m = re.search(r"errors=(\d+)", output)
        failed = (int(failed_m.group(1)) if failed_m else 0) + (int(errors_m.group(1)) if errors_m else 0)
        return max(0, total - failed), failed
    passed_m = re.search(r"(\d+)\s+passed", output)
    failed_p = re.search(r"(\d+)\s+failed", output)
    if passed_m or failed_p:
        return (int(passed_m.group(1)) if passed_m else 0), (int(failed_p.group(1)) if failed_p else 0)
    return (1, 0) if exit_code == 0 else (0, 1)


class VerificationRunnerPort(Protocol):
    """Transport-neutral port for Tier 1 and Tier 2 verification runners (FR-003)."""

    def run(
        self,
        *,
        workspace_path: Path,
        profile: VerificationProfile,
        feature_branch: str,
        head_sha: str,
    ) -> VerificationReport:
        ...


class SubprocessTier1Runner:
    """Mandatory fast Tier 1 sandbox runner: sanitized env, zero shell=True, strict timeout <= 120s."""

    def run(
        self,
        *,
        workspace_path: Path,
        profile: VerificationProfile,
        feature_branch: str,
        head_sha: str,
    ) -> VerificationReport:
        t0 = time.perf_counter()
        env = build_sanitized_sandbox_env()
        deadline = time.monotonic() + float(profile.tier1_timeout_seconds)
        logs: list[str] = []
        cmds_run: list[str] = []
        total_passed = 0
        total_failed = 0

        for cmd in profile.tier1_commands:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return VerificationReport(
                    tier=1,
                    runner_kind="subprocess_tier1",
                    status="timed_out",
                    exit_code=124,
                    passed_count=total_passed,
                    failed_count=max(1, total_failed),
                    duration_ms=(time.perf_counter() - t0) * 1000.0,
                    commands_executed=tuple(cmds_run),
                    redacted_log_excerpt=redact_text("\n".join(logs + ["Tier 1 verification timed out"]))[:8000],
                )
            cmd_display = " ".join(cmd)
            cmds_run.append(cmd_display)
            proc = subprocess.Popen(
                list(cmd),
                cwd=str(workspace_path),
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                start_new_session=True,
            )
            try:
                stdout, stderr = proc.communicate(timeout=remaining)
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                except OSError:
                    proc.kill()
                try:
                    out_t, err_t = proc.communicate(timeout=2.0)
                except Exception:
                    out_t, err_t = "", ""
                logs.append(f"$ {cmd_display}\n{out_t}\n{err_t}\n[TIMED_OUT]")
                return VerificationReport(
                    tier=1,
                    runner_kind="subprocess_tier1",
                    status="timed_out",
                    exit_code=124,
                    passed_count=total_passed,
                    failed_count=max(1, total_failed),
                    duration_ms=(time.perf_counter() - t0) * 1000.0,
                    commands_executed=tuple(cmds_run),
                    redacted_log_excerpt=redact_text("\n".join(logs))[:8000],
                )

            combined = f"{stdout}\n{stderr}".strip()
            logs.append(f"$ {cmd_display}\n{combined}")
            p_cnt, f_cnt = _parse_test_counts(combined, proc.returncode)
            total_passed += p_cnt
            total_failed += f_cnt
            if proc.returncode != 0:
                return VerificationReport(
                    tier=1,
                    runner_kind="subprocess_tier1",
                    status="failed",
                    exit_code=int(proc.returncode),
                    passed_count=total_passed,
                    failed_count=max(1, total_failed),
                    duration_ms=(time.perf_counter() - t0) * 1000.0,
                    commands_executed=tuple(cmds_run),
                    redacted_log_excerpt=redact_text("\n".join(logs))[:8000],
                )

        return VerificationReport(
            tier=1,
            runner_kind="subprocess_tier1",
            status="passed",
            exit_code=0,
            passed_count=total_passed,
            failed_count=0,
            duration_ms=(time.perf_counter() - t0) * 1000.0,
            commands_executed=tuple(cmds_run),
            redacted_log_excerpt=redact_text("\n".join(logs))[:8000],
        )


ComposeExecutor = Callable[[list[str], Path, float], tuple[int, str]]


class LocalDockerComposeTier2Runner:
    """Optional Tier 2 integration runner delegating to a local/dedicated Docker Compose worker."""

    def __init__(self, *, executor: ComposeExecutor | None = None) -> None:
        self._executor = executor

    def _default_executor(self, cmd: list[str], cwd: Path, timeout: float) -> tuple[int, str]:
        proc = subprocess.Popen(
            cmd,
            cwd=str(cwd),
            env=build_sanitized_sandbox_env(),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            start_new_session=True,
        )
        try:
            out, err = proc.communicate(timeout=timeout)
            return int(proc.returncode), f"{out}\n{err}".strip()
        except subprocess.TimeoutExpired:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except OSError:
                proc.kill()
            return 124, "docker compose Tier 2 timed out"

    def run(
        self,
        *,
        workspace_path: Path,
        profile: VerificationProfile,
        feature_branch: str,
        head_sha: str,
    ) -> VerificationReport:
        t0 = time.perf_counter()
        cmd: list[str] = ["docker", "compose"]
        for compose_file in profile.tier2_compose_files:
            cmd.extend(["-f", compose_file])
        if profile.tier2_command:
            cmd.extend(list(profile.tier2_command))
        else:
            cmd.extend(["run", "--rm", "app", "test"])

        exec_fn = self._executor or self._default_executor
        exit_code, output = exec_fn(cmd, workspace_path, float(profile.tier2_timeout_seconds))
        status = "passed" if exit_code == 0 else ("timed_out" if exit_code == 124 else "failed")
        p_cnt, f_cnt = _parse_test_counts(output, exit_code)
        return VerificationReport(
            tier=2,
            runner_kind="local_docker_compose",
            status=status,
            exit_code=exit_code,
            passed_count=p_cnt if status == "passed" else 0,
            failed_count=0 if status == "passed" else max(1, f_cnt),
            duration_ms=(time.perf_counter() - t0) * 1000.0,
            commands_executed=(" ".join(cmd),),
            redacted_log_excerpt=redact_text(output)[:8000],
        )


CiCheckFetcher = Callable[[str, str, str, float], tuple[str, str]]


class GitHubActionsTier2Runner:
    """Optional Tier 2 runner delegating integration tests to GitHub Actions CI over the feature branch."""

    def __init__(self, *, check_fetcher: CiCheckFetcher | None = None) -> None:
        self._check_fetcher = check_fetcher

    def run(
        self,
        *,
        workspace_path: Path,
        profile: VerificationProfile,
        feature_branch: str,
        head_sha: str,
    ) -> VerificationReport:
        t0 = time.perf_counter()
        workflow = profile.tier2_workflow_name or "ci"
        if self._check_fetcher is None:
            return VerificationReport(
                tier=2,
                runner_kind="github_actions_ci",
                status="error",
                exit_code=1,
                passed_count=0,
                failed_count=1,
                duration_ms=(time.perf_counter() - t0) * 1000.0,
                commands_executed=(f"github_actions:{workflow}@{feature_branch}",),
                redacted_log_excerpt="GitHub Actions check fetcher not configured",
            )
        ci_status, details = self._check_fetcher(
            workflow,
            feature_branch,
            head_sha,
            float(profile.tier2_timeout_seconds),
        )
        normalized = ci_status if ci_status in {"passed", "failed", "timed_out", "error"} else "failed"
        exit_code = 0 if normalized == "passed" else (124 if normalized == "timed_out" else 1)
        return VerificationReport(
            tier=2,
            runner_kind="github_actions_ci",
            status=normalized,
            exit_code=exit_code,
            passed_count=1 if normalized == "passed" else 0,
            failed_count=0 if normalized == "passed" else 1,
            duration_ms=(time.perf_counter() - t0) * 1000.0,
            commands_executed=(f"github_actions:{workflow}@{feature_branch}",),
            redacted_log_excerpt=redact_text(details)[:8000],
        )


class VerificationOrchestrator:
    """Runs mandatory Tier 1 followed by optional Tier 2 (defaults to 'none' for dev-server workflow)."""

    def __init__(
        self,
        *,
        tier1_runner: VerificationRunnerPort | None = None,
        compose_runner: VerificationRunnerPort | None = None,
        github_actions_runner: VerificationRunnerPort | None = None,
    ) -> None:
        self.tier1_runner = tier1_runner or SubprocessTier1Runner()
        self.compose_runner = compose_runner or LocalDockerComposeTier2Runner()
        self.github_actions_runner = github_actions_runner or GitHubActionsTier2Runner()

    def verify(
        self,
        *,
        workspace_path: Path,
        profile: VerificationProfile,
        feature_branch: str,
        head_sha: str,
    ) -> tuple[VerificationReport, VerificationReport]:
        tier1 = self.tier1_runner.run(
            workspace_path=workspace_path,
            profile=profile,
            feature_branch=feature_branch,
            head_sha=head_sha,
        )
        if tier1.status != "passed":
            tier2_skip = VerificationReport(
                tier=2,
                runner_kind=profile.tier2_runner,
                status="skipped",
                exit_code=0,
                passed_count=0,
                failed_count=0,
                duration_ms=0.0,
                commands_executed=(),
                redacted_log_excerpt="Skipped Tier 2 because Tier 1 failed",
            )
            return tier1, tier2_skip

        if profile.tier2_runner == "none":
            tier2 = VerificationReport(
                tier=2,
                runner_kind="none",
                status="skipped",
                exit_code=0,
                passed_count=0,
                failed_count=0,
                duration_ms=0.0,
                commands_executed=(),
                redacted_log_excerpt="Tier 2 disabled; product validates directly on development server (011)",
            )
            return tier1, tier2

        runner = (
            self.compose_runner
            if profile.tier2_runner == "local_docker_compose"
            else self.github_actions_runner
        )
        tier2 = runner.run(
            workspace_path=workspace_path,
            profile=profile,
            feature_branch=feature_branch,
            head_sha=head_sha,
        )
        return tier1, tier2
