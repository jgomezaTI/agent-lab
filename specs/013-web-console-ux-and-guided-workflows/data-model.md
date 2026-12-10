# Phase 1 Data Model: Web Console UX & Guided Relational Workflows (`013`)

**Feature**: `013-web-console-ux-and-guided-workflows`  
**Date**: 2026-12-10

All server-side domain entities remain strictly governed by `005`–`012`. Feature `013` introduces three client-side UI projection models in `frontend/src/types/api.ts` and `frontend/src/utils/validation.ts`:

## 1. `OnboardingChecklistStep`

Derived live on `OverviewPage` from tenant-scoped `/api/v1/*` collections.

| Field | Type | Rule |
| --- | --- | --- |
| `step_id` | `"vault" \| "product" \| "repo" \| "manual" \| "workflow"` | Ordered 1..5 |
| `step_number` | `1 \| 2 \| 3 \| 4 \| 5` | Sequential display index |
| `title` | `string` | Concise Spanish action title |
| `description` | `string` | Explains why this step is needed and how it links to the next |
| `completed` | `boolean` | Computed live (`secrets.some(s => s.configured)`, `products.length > 0`, `repos.length > 0`, `manuals.length > 0`, `changes.length > 0`) |
| `target_tab` | `NavTab` | Direct navigation target when clicking the CTA |
| `cta_label` | `string` | Action label (e.g., `"Configurar Vault"`, `"Registrar Producto"`) |

## 2. `FieldValidationErrors`

Per-field preventive validation map (`Record<string, string>`) produced by `frontend/src/utils/validation.ts` prior to any mutating `fetch`:

| Validator | Rule | Inline Spanish Message |
| --- | --- | --- |
| `validateProductId(v)` | `^[a-z0-9][a-z0-9._-]{1,63}$` | Solo minúsculas, números, `.`, `_` o `-` (ej. `masclientadmin`). |
| `validateRepoId(v)` | `^[a-z0-9][a-z0-9._-]{1,63}$` | Identificador interno en minúsculas sin espacios (ej. `repo_masclientadmin`). |
| `validateHttpsGitUrl(v)` | Starts with `https://`, non-empty host | Debe ser una URL Git válida con `https://` (ej. `https://github.com/org/repo.git`). |
| `validateSecretRef(v)` | `^secret://[A-Za-z0-9._-]+/[A-Za-z0-9._/-]+$` | Debe usar el formato `secret://<tenant>/<nombre>` (ej. `secret://enaex_brasil/github_token`). |
| `validateManualFile(file)` | Extension in `{.md, .txt, .tex}` and size `<= 5 MiB` | Solo se permiten archivos `.md`, `.txt` o `.tex` de hasta 5 MB. |

## 3. `ChangeLifecycleStage`

Derived deterministically from `EnrichedChangeItem` by `deriveChangeStages(item)` in `frontend/src/components/ChangeStageStepper.tsx`:

1. **Solicitud creada** (`done` always for persisted `ProductChangeRequest`)
2. **Parche & Pruebas Nivel 1** (`done` when `revisions.some(r => r.status === "ready_for_pr")`, else `current`)
3. **Despliegue en Desarrollo (`/gitPull`)** (`done` when `latest_deployment.status === "deployed"`, `waiting` when `"awaiting_manual_pull"`, else `current`/`locked`)
4. **Verificación Dev & `FrontReviewer`** (`done` when `latest_verification?.status === "passed"` and `latest_front_review` is `approved` or `skipped_not_applicable`)
5. **PR a `testing`** (`done` when testing PR is `merged`, `in_progress` when `open`)
6. **Aprobación 4-Eyes a `master`** (`done` when master PR is `merged`, `current` when `open`, `locked` otherwise)

## 4. Role-Aware Write Capability Helper

`canWriteConfig(session)`: returns `true` iff `session.roles` intersects `{"operator", "customer_admin", "platform_admin"}`. Used strictly to show helpful read-only banners in UI (server-side RBAC remains authoritative).
