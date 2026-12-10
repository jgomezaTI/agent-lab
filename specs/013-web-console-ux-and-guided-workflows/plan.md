# Implementation Plan: Web Console UX, Contextual Guidance & Guided Relational Workflows

**Branch**: `013-web-console-ux-and-guided-workflows` | **Date**: 2026-12-10 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/013-web-console-ux-and-guided-workflows/spec.md` and architectural research in [research.md](./research.md).

## Summary

Upgrade all 8 pages of the AgentLab Web Console (`frontend/`) into a self-explanatory, guided, relational administration experience with zero breaking backend changes and zero additional npm dependencies:

1. **Shared UX Primitives & Pure Validators (`frontend/src/utils/validation.ts`, `frontend/src/components/`)**:
   - `FormField` (accessible `<label htmlFor>`, required indicator, Spanish helper text, example, inline preventive error), `EmptyState` (actionable empty-state guidance), `SetupChecklist` (5-step live onboarding stepper + `adapter_mode` badge), and `ChangeStageStepper` (6-stage code-change lifecycle visual tracker).
   - Pure validators (`product_id`, `repo_id`, `https://` Git URL, `secret://` ref, `.md`/`.txt`/`.tex` <= 5 MB file validation) and UTC time-range presets (`Última hora`, `Hoy`, `Últimos 7 días`).
2. **Platform-Wide Relational & Guided Pages (`frontend/src/pages/`)**:
   - **`OverviewPage`**: Interactive 5-step onboarding checklist with live completion status, direct navigation buttons, and active server mode indicator (`Modo Sandbox Offline` vs `Modo Live: GitHub + LiteLLM`).
   - **`VaultPage`**: Product selector (`*` or specific product), auto-suggested editable `secret://<tenant>/<provider>_<product>` reference, clear write-only explanation, loading states, and empty state.
   - **`ReposAndProductsPage`**: Explicit **Product selector** + **Active Vault Secret selector** (filtering/warning on revoked secrets + direct link to Vault if none exists), full labeled fields (`production_branch`, `testing_branch`, `allowed_paths`, `forbidden_paths`, `languages`, `verification_profile`, `dev_server_base_url`, `/gitPull` mode explanation, `FrontReviewer` routes), preventive validation, and read-only role banner.
   - **`ManualsAndMcpPage`**: Dynamic Product selector (removing hardcoded `masclientadmin`), local `.md`/`.txt`/`.tex` file upload with preventive extension/size validation, `format`/`version`/`classification` selectors, and explicit explanation of MCP `kill-switch` & RPM quotas.
   - **`ChangesWorkspacePage`**: Dynamic Product & linked Repository selectors, 6-stage `ChangeStageStepper` highlighting the next recommended step and disabling out-of-order actions with reasons, server `adapter_mode` indicator, and loading states.
   - **`ChatPlaygroundPage`**: Dynamic Product selector populated from real registered products, missing-manual/missing-repo contextual notice, and collapsible `masclientadmin` widget proxy integration guide.
   - **`AuditExplorerPage`**: Quick UTC presets (`Última hora`, `Hoy`, `Últimos 7 días`), one-click `trace_id` copy button, labeled filter inputs, and digest explanation (`before_digest`/`after_digest`) in the correlated timeline drawer.
   - **`LoginPage` & `Layout`**: Clear role/mode indicators, loading feedback, and navigation wiring (`onSelectTab` passed into `OverviewPage`, `ReposAndProductsPage`, `ChatPlaygroundPage`).
3. **Verification & Regression Gate**:
   - Expanded Vitest suite in `frontend/src/__tests__/AppSecurityAndFlows.test.tsx` + new `frontend/src/__tests__/GuidedUxAndValidation.test.tsx`, `npm run typecheck`, `npm run test`, `npm run build` (`frontend/dist/`), and full backend `.venv/bin/pytest -q` (`001`–`012`, including static XSS/storage security scan).

## Technical Context

**Language/Version**: TypeScript 5.7 + React 19 + Vite 6 + Tailwind CSS v4 (zero new npm dependencies; zero backend breaking changes).  
**Primary API Surface**: Consumes existing `012` `/api/v1/*` endpoints (`frontend/src/api/client.ts` minor DTO typing extensions for `classification`, `repo_id`, and `adapter_mode`).  
**Testing**: Vitest + `@testing-library/react` + `tsc --noEmit` + `vite build` + existing backend `pytest` security & E2E suites.  
**Constraints**:
- Zero `dangerouslySetInnerHTML`, zero `localStorage`/`sessionStorage` anywhere in `frontend/src/` (enforced by `test_web_api_security.py`).
- Zero raw Vault secret exposure (`SC-002` / `FR-003`).
- All 44 OpenAPI endpoints & 264 backend tests remain 100% green.

## Constitution Check (`v1.1.0`)

| Principle | Verification | Status |
| --- | --- | --- |
| **I. Contract-First & Library-First** | Reuses `012` strict OpenAPI 3.1 contracts (`additionalProperties: false`); pure validation utilities separated from React view components. | **PASS** |
| **II. Repository Analysis Is Evidence, Not Runtime Authority** | No changes to `packages/repository-mapper` or runtime boundaries. | **PASS** |
| **III. Least Privilege & Customer Isolation** | Role-aware UI banners guide read-only users without bypassing server-side RBAC or tenant isolation; Vault selectors exclude/warn on revoked credentials. | **PASS** |
| **IV. Human-Governed Generation & Publication** | 6-stage `ChangeStageStepper` reinforces sequential governance and 4-eyes `master` promotion rules visibly in UI. | **PASS** |
| **V. Untrusted Content & Defensive Boundaries** | Preventive client validation + strict React text escaping (`0` `dangerouslySetInnerHTML`, `0` browser storage writes, strict CSP preserved). | **PASS** |
| **VI. Traceability, Evaluation & Reproducibility (`v1.1.0`)** | Audit Explorer gains quick UTC presets, one-click `trace_id` copy, and digest explanations; reproducible Vitest + backend security verification. | **PASS** |
| **VII. Incremental Delivery & Operational Simplicity** | Zero new third-party dependencies; compiles cleanly into existing single-container `frontend/dist/`. | **PASS** |

## Project Structure

```text
specs/013-web-console-ux-and-guided-workflows/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── tasks.md

frontend/src/
├── api/client.ts                                  # Extended DTO args: classification, repo_id, adapter_mode
├── utils/
│   └── validation.ts                              # Preventive field/file validators + UTC date-range presets
├── components/
│   ├── FormField.tsx                              # Accessible label + helper + example + inline error
│   ├── EmptyState.tsx                             # Standardized actionable empty state
│   ├── SetupChecklist.tsx                         # 5-step interactive onboarding checklist + adapter_mode badge
│   ├── ChangeStageStepper.tsx                     # 6-stage code-change progress stepper + stage derivation
│   └── Layout.tsx                                 # Displays active server adapter_mode badge in sidebar
├── pages/
│   ├── OverviewPage.tsx                           # Live SetupChecklist + quick navigation
│   ├── VaultPage.tsx                              # Product selector + auto secret_ref + write-only guidance + loading
│   ├── ReposAndProductsPage.tsx                   # Explicit Product & Vault selectors, full labeled Git fields, preventive validation
│   ├── ManualsAndMcpPage.tsx                      # Dynamic Product selector, .md/.txt/.tex file upload, classification, MCP guidance
│   ├── ChangesWorkspacePage.tsx                   # Dynamic Product/Repo selectors, 6-stage stepper, disabled-step reasons, loading
│   ├── ChatPlaygroundPage.tsx                     # Dynamic Product selector, missing-manual notice, collapsible widget guide
│   └── AuditExplorerPage.tsx                      # Quick UTC presets, copy trace_id, labeled filters, digest explanations
├── App.tsx                                        # Wires onSelectTab & adapterMode across pages
└── __tests__/
    ├── AppSecurityAndFlows.test.tsx               # Preserved 5 security & governance tests
    └── GuidedUxAndValidation.test.tsx             # New Vitest suite verifying US1-US4, SC-001..SC-005
```
