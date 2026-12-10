from __future__ import annotations

import base64
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
from typing import Iterable, Protocol
import urllib.error
import urllib.parse
import urllib.request

from backend.app.audit.events import redact_text
from backend.app.code_change.models import CodeChangeRevision
from backend.app.connectors.ports import SecretProviderPort
from backend.app.connectors.secrets import resolve_secret_for_tenant
from backend.app.repo_registry.models import ProductRepositoryRegistration
from backend.app.repo_registry.path_policy import MANDATORY_PROTECTED_BRANCHES, validate_branch_syntax

from .models import (
    DevServerVerificationReport,
    FrontReviewReport,
    GitHubAuthError,
    MergeConflictError,
    PrGovernanceError,
    ProtectedBranchPushError,
    ToctouConflictError,
)


def assert_push_allowed(
    branch: str,
    *,
    protected_branches: Iterable[str] = MANDATORY_PROTECTED_BRANCHES,
    force: bool = False,
) -> str:
    """Hard fail-closed guard blocking direct push or force-push to protected branches (FR-001, SC-001)."""
    if force:
        raise ProtectedBranchPushError("force-push is strictly forbidden across all branches")
    clean = validate_branch_syntax(branch, field_name="push_branch")
    protected_lower = {b.lower() for b in protected_branches} | {b.lower() for b in MANDATORY_PROTECTED_BRANCHES}
    if clean.lower() in protected_lower:
        raise ProtectedBranchPushError(
            f"direct push to protected branch '{clean}' is strictly forbidden; open a Pull Request instead"
        )
    return clean


def render_pr_governance_body(
    *,
    revision: CodeChangeRevision,
    dev_verification: DevServerVerificationReport | None = None,
    front_review: FrontReviewReport | None = None,
    dev_server_url: str | None = None,
) -> str:
    """Build structured, secret-redacted PR governance manifest (FR-005)."""
    tier1_s = revision.tier1_report.status if revision.tier1_report else "none"
    tier2_s = revision.tier2_report.status if revision.tier2_report else "skipped"
    sec_s = next((r.verdict for r in revision.review_reports if r.reviewer_name == "security_reviewer"), "unknown")
    opt_s = next((r.verdict for r in revision.review_reports if r.reviewer_name == "optimization_reviewer"), "unknown")
    dev_s = dev_verification.status if dev_verification else "pending"
    front_s = front_review.status if front_review else "pending"

    lines = [
        "## AgentLab Governed Change Manifest",
        "",
        f"- **Request ID**: `{revision.request_id}`",
        f"- **Revision ID**: `{revision.revision_id}` (`#{revision.revision_number}`)",
        f"- **Trace ID**: `{revision.trace_id}`",
        f"- **Base Commit SHA**: `{revision.base_commit_sha}`",
        f"- **Diff Digest (SHA-256)**: `{revision.diff_digest}`",
        f"- **Changed Files**: `{len(revision.changed_files)}` (`{revision.changed_lines}` lines)",
        f"- **Total LLM Cost (USD)**: `${revision.total_cost_usd:.6f}`",
        "",
        "### Verification & Security Gates",
        f"- **DiffScopeGuard**: `{'passed' if revision.diff_guard.passed else 'failed'}`",
        f"- **Tier 1 (Fast Sandbox)**: `{tier1_s}`",
        f"- **Tier 2 (Optional CI/Compose)**: `{tier2_s}`",
        f"- **SecurityReviewer**: `{sec_s}` | **OptimizationReviewer**: `{opt_s}`",
        f"- **Dev-Server Verification**: `{dev_s}`" + (f" ({dev_server_url})" if dev_server_url else ""),
        f"- **FrontReviewer**: `{front_s}`"
        + (f" (`vision_mode={front_review.vision_mode}`, screenshots=`{len(front_review.screenshot_artifacts)}`)" if front_review else ""),
    ]
    if front_review and front_review.summary:
        lines.append(f"- **FrontReviewer Summary**: {redact_text(front_review.summary)}")
    return redact_text("\n".join(lines))


@dataclass(frozen=True)
class RemotePullRequestState:
    pr_number: int
    pr_url: str
    source_branch: str
    target_branch: str
    head_sha: str
    ci_status: str
    mergeable: bool
    state: str  # "open" | "merged" | "closed"
    merge_commit_sha: str | None = None


class GitHostingPort(Protocol):
    """Port abstracting Git branch pushes, Pull Requests, controlled merges, and revert branches."""

    def push_feature_branch(
        self,
        *,
        registration: ProductRepositoryRegistration,
        workspace_path: Path,
        feature_branch: str,
        force: bool = False,
    ) -> str:
        """Push feature branch and return remote head_sha."""
        ...

    def create_pull_request(
        self,
        *,
        registration: ProductRepositoryRegistration,
        source_branch: str,
        target_branch: str,
        title: str,
        body: str,
        labels: tuple[str, ...] = (),
    ) -> RemotePullRequestState:
        ...

    def get_pull_request(
        self,
        *,
        registration: ProductRepositoryRegistration,
        pr_number: int,
    ) -> RemotePullRequestState:
        ...

    def merge_pull_request(
        self,
        *,
        registration: ProductRepositoryRegistration,
        pr_number: int,
        expected_head_sha: str,
        commit_title: str,
    ) -> str:
        """Merge PR strictly matching expected_head_sha; return merge_commit_sha."""
        ...

    def create_revert_branch(
        self,
        *,
        registration: ProductRepositoryRegistration,
        target_branch: str,
        merge_commit_sha: str,
        rollback_branch: str,
        local_workspace_path: Path | None = None,
    ) -> str:
        """Create non-destructive `git revert` branch and return its head_sha (zero force-push)."""
        ...


def _parse_github_owner_repo(repo_url: str) -> tuple[str, str]:
    parsed = urllib.parse.urlsplit(repo_url)
    path = parsed.path.strip("/").removesuffix(".git")
    parts = path.split("/")
    if len(parts) < 2:
        raise PrGovernanceError(f"cannot parse GitHub owner/repo from {repo_url!r}")
    return parts[-2], parts[-1]


class GitHubPullRequestAdapter:
    """Zero-dependency stdlib HTTPS GitHub REST + in-memory GIT_CONFIG_* push adapter (FR-001)."""

    def __init__(
        self,
        *,
        secret_provider: SecretProviderPort,
        api_base_url: str = "https://api.github.com",
        timeout_seconds: float = 15.0,
    ) -> None:
        self.secret_provider = secret_provider
        self.api_base_url = api_base_url.rstrip("/")
        self.timeout_seconds = float(timeout_seconds)

    def _resolve_token(self, registration: ProductRepositoryRegistration) -> str:
        return resolve_secret_for_tenant(
            self.secret_provider,
            registration.vault_token_ref,
            tenant_id=registration.tenant_id,
        )

    def _api_request(
        self,
        *,
        registration: ProductRepositoryRegistration,
        method: str,
        path: str,
        payload: dict | None = None,
    ) -> dict:
        token = self._resolve_token(registration)
        url = f"{self.api_base_url}{path}"
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        headers = {
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "AgentLab-Governance/1.0",
        }
        if data is not None:
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
                raw = resp.read().decode("utf-8").strip()
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as exc:
            if exc.code in {401, 403}:
                raise GitHubAuthError(f"GitHub rejected credentials (HTTP {exc.code})") from exc
            if exc.code == 409:
                raise MergeConflictError("GitHub reported merge conflict or head SHA mismatch (HTTP 409)") from exc
            raise PrGovernanceError(f"GitHub API {method} failed (HTTP {exc.code})") from exc
        except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
            safe = redact_text(str(exc).replace(token, "[REDACTED]"))
            raise PrGovernanceError(f"GitHub API request failed: {safe}") from exc

    def push_feature_branch(
        self,
        *,
        registration: ProductRepositoryRegistration,
        workspace_path: Path,
        feature_branch: str,
        force: bool = False,
    ) -> str:
        clean_branch = assert_push_allowed(
            feature_branch,
            protected_branches=registration.protected_branches,
            force=force,
        )
        token = self._resolve_token(registration)
        env = {
            "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
            "HOME": os.environ.get("HOME", "/tmp"),
            "GIT_TERMINAL_PROMPT": "0",
            "LC_ALL": "C",
        }
        if urllib.parse.urlsplit(registration.repo_url).scheme in {"http", "https"}:
            basic = base64.b64encode(f"x-access-token:{token}".encode("utf-8")).decode("ascii")
            env["GIT_CONFIG_COUNT"] = "1"
            env["GIT_CONFIG_KEY_0"] = "http.extraHeader"
            env["GIT_CONFIG_VALUE_0"] = f"AUTHORIZATION: Basic {basic}"

        proc = subprocess.run(
            ["git", "push", "origin", f"HEAD:refs/heads/{clean_branch}"],
            cwd=str(workspace_path),
            env=env,
            capture_output=True,
            text=True,
            timeout=120.0,
            check=False,
        )
        if proc.returncode != 0:
            err = redact_text((proc.stderr or proc.stdout).replace(token, "[REDACTED]"))
            if "401" in err or "403" in err or "authentication failed" in err.lower():
                raise GitHubAuthError(f"git push authentication failed: {err}")
            raise PrGovernanceError(f"git push failed: {err}")

        sha = subprocess.run(
            ["git", "rev-parse", "HEAD"],
            cwd=str(workspace_path),
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
        return sha

    def create_pull_request(
        self,
        *,
        registration: ProductRepositoryRegistration,
        source_branch: str,
        target_branch: str,
        title: str,
        body: str,
        labels: tuple[str, ...] = (),
    ) -> RemotePullRequestState:
        owner, repo = _parse_github_owner_repo(registration.repo_url)
        res = self._api_request(
            registration=registration,
            method="POST",
            path=f"/repos/{owner}/{repo}/pulls",
            payload={"title": redact_text(title), "head": source_branch, "base": target_branch, "body": redact_text(body)},
        )
        pr_num = int(res["number"])
        if labels:
            self._api_request(
                registration=registration,
                method="POST",
                path=f"/repos/{owner}/{repo}/issues/{pr_num}/labels",
                payload={"labels": list(labels)},
            )
        return RemotePullRequestState(
            pr_number=pr_num,
            pr_url=str(res["html_url"]),
            source_branch=source_branch,
            target_branch=target_branch,
            head_sha=str(res["head"]["sha"]),
            ci_status="pending",
            mergeable=bool(res.get("mergeable", True)),
            state="open",
        )

    def get_pull_request(
        self,
        *,
        registration: ProductRepositoryRegistration,
        pr_number: int,
    ) -> RemotePullRequestState:
        owner, repo = _parse_github_owner_repo(registration.repo_url)
        res = self._api_request(
            registration=registration,
            method="GET",
            path=f"/repos/{owner}/{repo}/pulls/{pr_number}",
        )
        head_sha = str(res["head"]["sha"])
        status_res = self._api_request(
            registration=registration,
            method="GET",
            path=f"/repos/{owner}/{repo}/commits/{head_sha}/status",
        )
        gh_state = str(status_res.get("state", "pending"))
        ci_status = "passed" if gh_state == "success" else ("failed" if gh_state in {"failure", "error"} else "pending")
        return RemotePullRequestState(
            pr_number=int(res["number"]),
            pr_url=str(res["html_url"]),
            source_branch=str(res["head"]["ref"]),
            target_branch=str(res["base"]["ref"]),
            head_sha=head_sha,
            ci_status=ci_status,
            mergeable=res.get("mergeable") is not False,
            state="merged" if res.get("merged") else str(res.get("state", "open")),
            merge_commit_sha=res.get("merge_commit_sha"),
        )

    def merge_pull_request(
        self,
        *,
        registration: ProductRepositoryRegistration,
        pr_number: int,
        expected_head_sha: str,
        commit_title: str,
    ) -> str:
        owner, repo = _parse_github_owner_repo(registration.repo_url)
        res = self._api_request(
            registration=registration,
            method="PUT",
            path=f"/repos/{owner}/{repo}/pulls/{pr_number}/merge",
            payload={
                "sha": expected_head_sha,
                "commit_title": redact_text(commit_title),
                "merge_method": "merge",
            },
        )
        return str(res["sha"])

    def create_revert_branch(
        self,
        *,
        registration: ProductRepositoryRegistration,
        target_branch: str,
        merge_commit_sha: str,
        rollback_branch: str,
        local_workspace_path: Path | None = None,
    ) -> str:
        clean_rb = assert_push_allowed(
            rollback_branch,
            protected_branches=registration.protected_branches,
            force=False,
        )
        if local_workspace_path is None:
            raise PrGovernanceError("local_workspace_path is required to execute real git revert")
        subprocess.run(["git", "checkout", target_branch], cwd=str(local_workspace_path), check=True, capture_output=True)
        subprocess.run(["git", "checkout", "-b", clean_rb], cwd=str(local_workspace_path), check=True, capture_output=True)
        subprocess.run(
            ["git", "revert", "--no-edit", merge_commit_sha],
            cwd=str(local_workspace_path),
            check=True,
            capture_output=True,
        )
        return self.push_feature_branch(
            registration=registration,
            workspace_path=local_workspace_path,
            feature_branch=clean_rb,
            force=False,
        )


class InMemoryGitHostingDouble:
    """Deterministic offline GitHostingPort double supporting real local git revert, TOCTOU, and conflicts."""

    def __init__(self, *, auth_expired: bool = False) -> None:
        self.auth_expired = auth_expired
        self.pushed_branches: dict[str, str] = {}
        self.force_push_attempts = 0
        self._next_pr = 1
        self._prs: dict[int, dict] = {}

    def _check_auth(self) -> None:
        if self.auth_expired:
            raise GitHubAuthError("GitHub rejected credentials (HTTP 401)")

    def push_feature_branch(
        self,
        *,
        registration: ProductRepositoryRegistration,
        workspace_path: Path,
        feature_branch: str,
        force: bool = False,
    ) -> str:
        if force:
            self.force_push_attempts += 1
        clean_branch = assert_push_allowed(
            feature_branch,
            protected_branches=registration.protected_branches,
            force=force,
        )
        self._check_auth()
        if (workspace_path / ".git").exists():
            sha = subprocess.run(
                ["git", "rev-parse", "HEAD"],
                cwd=str(workspace_path),
                capture_output=True,
                text=True,
                check=True,
            ).stdout.strip()
        else:
            sha = hashlib.sha1(f"{registration.repo_id}:{clean_branch}:{secrets.token_hex(4)}".encode()).hexdigest()
        self.pushed_branches[clean_branch] = sha
        return sha

    def create_pull_request(
        self,
        *,
        registration: ProductRepositoryRegistration,
        source_branch: str,
        target_branch: str,
        title: str,
        body: str,
        labels: tuple[str, ...] = (),
    ) -> RemotePullRequestState:
        self._check_auth()
        pr_num = self._next_pr
        self._next_pr += 1
        head_sha = self.pushed_branches.get(
            source_branch,
            hashlib.sha1(f"{source_branch}:{pr_num}".encode()).hexdigest(),
        )
        entry = {
            "pr_number": pr_num,
            "pr_url": f"https://github.com/MAS-Consultores/{registration.product_id}/pull/{pr_num}",
            "source_branch": source_branch,
            "target_branch": target_branch,
            "head_sha": head_sha,
            "ci_status": "passed",
            "mergeable": True,
            "state": "open",
            "merge_commit_sha": None,
            "title": title,
            "body": body,
            "labels": list(labels),
        }
        self._prs[pr_num] = entry
        return self._to_state(entry)

    def get_pull_request(
        self,
        *,
        registration: ProductRepositoryRegistration,
        pr_number: int,
    ) -> RemotePullRequestState:
        self._check_auth()
        if pr_number not in self._prs:
            raise PrGovernanceError(f"PR #{pr_number} not found")
        return self._to_state(self._prs[pr_number])

    def set_pr_ci_status(self, pr_number: int, ci_status: str) -> None:
        self._prs[pr_number]["ci_status"] = ci_status

    def set_pr_mergeable(self, pr_number: int, mergeable: bool) -> None:
        self._prs[pr_number]["mergeable"] = mergeable

    def simulate_new_commit_on_pr(self, pr_number: int, new_head_sha: str | None = None) -> str:
        sha = new_head_sha or hashlib.sha1(secrets.token_bytes(16)).hexdigest()
        self._prs[pr_number]["head_sha"] = sha
        return sha

    def merge_pull_request(
        self,
        *,
        registration: ProductRepositoryRegistration,
        pr_number: int,
        expected_head_sha: str,
        commit_title: str,
    ) -> str:
        self._check_auth()
        entry = self._prs[pr_number]
        if not entry["mergeable"]:
            raise MergeConflictError(f"PR #{pr_number} has merge conflicts")
        if entry["head_sha"] != expected_head_sha:
            raise ToctouConflictError(
                f"PR #{pr_number} head_sha changed from {expected_head_sha} to {entry['head_sha']}"
            )
        merge_sha = hashlib.sha1(f"merge:{pr_number}:{expected_head_sha}".encode()).hexdigest()
        entry["state"] = "merged"
        entry["merge_commit_sha"] = merge_sha
        self.pushed_branches[entry["target_branch"]] = merge_sha
        return merge_sha

    def create_revert_branch(
        self,
        *,
        registration: ProductRepositoryRegistration,
        target_branch: str,
        merge_commit_sha: str,
        rollback_branch: str,
        local_workspace_path: Path | None = None,
    ) -> str:
        clean_rb = assert_push_allowed(
            rollback_branch,
            protected_branches=registration.protected_branches,
            force=False,
        )
        self._check_auth()
        if local_workspace_path is not None and (local_workspace_path / ".git").exists():
            subprocess.run(["git", "checkout", target_branch], cwd=str(local_workspace_path), check=True, capture_output=True)
            subprocess.run(["git", "checkout", "-b", clean_rb], cwd=str(local_workspace_path), check=True, capture_output=True)
            subprocess.run(
                ["git", "revert", "--no-edit", merge_commit_sha],
                cwd=str(local_workspace_path),
                check=True,
                capture_output=True,
            )
            sha = subprocess.run(
                ["git", "rev-parse", "HEAD"],
                cwd=str(local_workspace_path),
                capture_output=True,
                text=True,
                check=True,
            ).stdout.strip()
        else:
            sha = hashlib.sha1(f"revert:{target_branch}:{merge_commit_sha}:{clean_rb}".encode()).hexdigest()
        self.pushed_branches[clean_rb] = sha
        return sha

    @staticmethod
    def _to_state(entry: dict) -> RemotePullRequestState:
        return RemotePullRequestState(
            pr_number=entry["pr_number"],
            pr_url=entry["pr_url"],
            source_branch=entry["source_branch"],
            target_branch=entry["target_branch"],
            head_sha=entry["head_sha"],
            ci_status=entry["ci_status"],
            mergeable=entry["mergeable"],
            state=entry["state"],
            merge_commit_sha=entry["merge_commit_sha"],
        )
