# Phase 0 Architectural Research: Web Console UX, Contextual Guidance & Guided Relational Workflows (`013`)

**Feature**: `013-web-console-ux-and-guided-workflows`  
**Date**: 2026-12-10  
**Constitution Baseline**: `v1.1.0`

## 1. Zero Breaking Changes Over `012` REST Contracts

- **Decision**: Implement `013` purely in `frontend/` (React 19 + TypeScript + Vite + Tailwind CSS) consuming the existing `012` `/api/v1/*` contract (`contracts/web-application.openapi.json`), which already supports `adapter_mode` in `/api/v1/connectors/health`, `classification` in `POST /api/v1/manuals`, `repo_id` in `POST /api/v1/changes`, and full repository parameters (`production_branch`, `testing_branch`, `forbidden_paths`, `languages`, `verification_profile`, `dev_server_base_url`, `dev_git_pull_mode`, `review_routes`).
- **Rationale**: Keeps all 44 OpenAPI endpoints and 264 backend tests 100% stable and backward-compatible while closing every real-world usability gap discovered when operating the Web Console live.
- **Alternatives Considered**:
  - Adding a new backend `/api/v1/onboarding` aggregator endpoint: rejected as unnecessary complexity because `OverviewPage` already fetches `products`, `vault/secrets`, `repositories`, `manuals`, `changes`, and `connectors/health` in parallel.

## 2. Shared UX Primitives & Pure TypeScript Preventive Validation

- **Decision**: Introduce four focused, reusable, XSS-safe UI primitives in `frontend/src/components/` plus a pure validation/date-preset module in `frontend/src/utils/validation.ts`:
  1. `FormField.tsx`: enforces accessible `<label htmlFor>`, required badge, concise Spanish helper text, concrete example, and inline error message for 100% of form controls.
  2. `EmptyState.tsx`: standardized empty-state card with actionable CTA button to navigate directly to the prerequisite view or focus the creation form.
  3. `SetupChecklist.tsx`: interactive 5-step onboarding stepper on `OverviewPage` reflecting live completion of Vault → Product → Git Repo → Manual → Chat/Change, plus server `adapter_mode` badge (`Modo Sandbox Offline` vs `Modo Live: GitHub + LiteLLM`).
  4. `ChangeStageStepper.tsx`: deterministic 6-stage lifecycle visual tracker for `ChangesWorkspacePage` deriving current stage, next eligible action, and human-readable disable reasons for out-of-order steps.
  5. `validation.ts`: pure client-side validators (`validateProductId`, `validateRepoId`, `validateHttpsGitUrl`, `validateSecretRef`, `validateManualFile`, `computeUtcRangePreset`) that mirror backend Pydantic rules and run before network requests.
- **Rationale**: Eliminates duplicated form markup, guarantees consistent Spanish guidance across all 7 authenticated pages, prevents cryptic `422` errors, and makes every UX rule trivially testable in Vitest.
- **Alternatives Considered**:
  - Adding heavy form libraries (`react-hook-form` + `zod`): rejected to keep zero new npm dependencies and fast deterministic builds (`< 2.5s`).

## 3. Strict Security Preservation Under Constitution `v1.1.0`

- **Decision**: All new UX components render exclusively escaped React text nodes (`0` `dangerouslySetInnerHTML`), never touch `localStorage` or `sessionStorage`, preserve Vault write-only behavior (clearing secret inputs immediately and warning/filtering revoked credentials in relational dropdowns), and surface role-aware read-only notices (`auditor`, `end_user`) without relaxing server-side RBAC.
- **Rationale**: Ensures `backend/tests/security/test_web_api_security.py` static AST/source scans and Vitest XSS/4-eyes/Vault security assertions remain 100% green.
