from __future__ import annotations

from dataclasses import dataclass

from backend.app.agents.ports import ArtifactReviewerPort


@dataclass(frozen=True)
class RegisteredReviewer:
    reviewer: ArtifactReviewerPort
    mandatory: bool = False


class ReviewerRegistry:
    """Extensible registry for deterministic and specialized agent reviewers."""

    def __init__(self) -> None:
        self._entries: dict[str, RegisteredReviewer] = {}

    def register(self, reviewer: ArtifactReviewerPort, *, mandatory: bool = False) -> None:
        role = reviewer.reviewer_role
        if not role:
            raise ValueError("reviewer must define a non-empty reviewer_role")
        self._entries[role] = RegisteredReviewer(reviewer=reviewer, mandatory=mandatory)

    def get(self, role: str) -> ArtifactReviewerPort | None:
        entry = self._entries.get(role)
        return entry.reviewer if entry else None

    def mandatory_roles(self) -> tuple[str, ...]:
        return tuple(sorted(role for role, entry in self._entries.items() if entry.mandatory))

    def optional_roles(self) -> tuple[str, ...]:
        return tuple(sorted(role for role, entry in self._entries.items() if not entry.mandatory))

    def resolve_for_run(
        self,
        *,
        policy_mandatory_roles: tuple[str, ...],
        selected_optional_roles: tuple[str, ...] = (),
    ) -> tuple[list[ArtifactReviewerPort], list[str]]:
        """Return (reviewers_to_execute, missing_mandatory_roles)."""
        requested = list(dict.fromkeys([*policy_mandatory_roles, *self.mandatory_roles(), *selected_optional_roles]))
        reviewers: list[ArtifactReviewerPort] = []
        missing_mandatory: list[str] = []
        mandatory_set = set(policy_mandatory_roles) | set(self.mandatory_roles())
        for role in requested:
            entry = self._entries.get(role)
            if entry is None:
                if role in mandatory_set:
                    missing_mandatory.append(role)
                continue
            reviewers.append(entry.reviewer)
        return reviewers, sorted(missing_mandatory)
