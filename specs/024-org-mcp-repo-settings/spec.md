# Feature Specification: Organization MCP Repository Settings and Product Repository Pairing

**Feature Branch**: `024-org-mcp-repo-settings`
**Created**: 2026-12-23
**Status**: Draft
**Depends On**: `014-mas-nestjs-react-mcp-catalog-foundation`, `022-form-modals`
**Input**: User description: "An organization has both its product repository (deployed to production) and a dedicated client MCP server repository per product. Update organization onboarding and management to store organization-level MCP repository configuration directly within the organization creation and profile modals (keeping separate modals for organization, product, and repository), and make each product's pair of repositories (product repository and MCP server repository) explicit and easy to manage."

## Clarifications

### Session 2026-12-23 (Pass 1)

- Q: How should organization MCP defaults be initialized, cleared, scoped, and authorized when binding a Vault credential? → A: Default production (`master`) and integration (`testing`) branches are always persisted with defaults while `mcpGithubOwner`, `mcpTemplateRepo`, and `mcpSecretRefId` are nullable (`null` means unconfigured and can be cleared). Updates to organization MCP defaults are prospective only (never retroactively modifying existing repositories), validate effective branch distinctness on partial updates, and require any bound `mcpSecretRefId` to be an active same-organization credential with `providerType === "github_pat"` and `allowedHost === "github.com"`. Listing or binding a non-null Vault credential requires Vault view permission (`secretos:ver`) on the same organization; users with organization-edit or repository-create permission who lack Vault view permission can still manage non-secret fields with a localized unavailable notice in the credential selector.
- Q: How does Vault credential revocation interact with organization lifecycle (`inactive` vs soft-deleted) and audit logging? → A: Binding liveness follows non-deleted status (`deletedAt IS NULL`): non-deleted `inactive` organizations still block revocation, soft-deleted organizations release the binding lock, and restoring a soft-deleted organization automatically clears `mcpSecretRefId` if the previously bound credential is no longer active. Blocked revocation returns a dedicated conflict reason (`bound_to_customer_mcp_config`) distinct from repository bindings and explicitly records `vault.secret_revoked` with `result: "denied"`, `customerId`, `secretRefId`, and `reason: "bound_to_customer_mcp_config"`.
- Q: Does the single active repository per `(product, role)` invariant also apply to soft-delete restore, and how are pre-existing duplicates handled? → A: Yes; the invariant applies to both registration and soft-delete restore, returning a dedicated role-conflict error distinct from duplicate Git URL conflicts. Pre-existing environments with duplicate active `(product, role)` records must resolve duplicates manually before applying the schema constraint (fail-fast migration; never silently delete customer data).
- Q: How should the per-product repository pair view be structured on the Clients and Repositories screen, and what permission boundary applies? → A: Display a dedicated flat section between Clients and Repositories backed by the paginated product list embedding lightweight pair-status summaries in a single query (avoiding N+1 lookups and pagination drift), with a client filter and empty states. Pair presence (connected or pending, rendered with accessible non-color indicators) is visible under product-view permission; repository details (URL, branches) require repository-view permission, and pending-slot connect actions appear in each product row's action menu gated by repository-create permission with focus returning to the row's action trigger on close.
- Q: What modal sizing, pre-fill/reset behavior, `allowedPaths` visibility, and accessibility wiring apply to the organization and repository modals? → A: The extended organization creation modal and the organization MCP configuration modal both use medium (`md`, 560 px) scrollable dialogs with programmatic field grouping. In the repository registration modal, pre-selected organization/product/role stay editable with initial focus on the Git URL input; changing organization resets dependent product, credential, and defaults; switching role to `mcp_server` applies org MCP defaults only to untouched fields and clears `allowedPaths`; `allowedPaths` is conditionally shown only for `product_app`; Vault selectors include an explicit none option and non-blocking empty-state helper; and all touched modals wire per-field inline validation errors with `aria-invalid` and `aria-describedby`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Configure MCP Repository Defaults When Creating or Editing an Organization (Priority: P1)

As a platform administrator onboarding a new client organization, I want to configure the organization's default MCP repository settings (target GitHub organization/owner, optional template repository reference, default production and integration branch names, and Vault credential reference for GitHub) directly inside the organization creation modal and edit them later in a dedicated organization MCP configuration modal, so every product created under that organization inherits consistent, secure MCP repository conventions without re-entering them every time.

**Why this priority**: Organizations cannot reliably standardize or prepare automated creation of per-product MCP repositories without first persisting their target GitHub owner, branch policy, template preference, and Vault credential binding at the organization level.

**Independent Test**: Open the organization creation modal, enter the organization identifier, display name, and optional MCP settings (GitHub owner, template reference, production/integration branches), save, and verify the organization is created with those MCP defaults persisted and editable through the organization's MCP configuration modal without touching any product or repository records.

**Acceptance Scenarios**:

1. **Given** an authenticated administrator with organization creation permission, **When** they create a new organization providing only the required identifier and display name, **Then** the organization is created with nullable MCP fields (`mcpGithubOwner`, `mcpTemplateRepo`, `mcpSecretRefId`) unset (`null`), default MCP branch names (`master` and `testing`), and ready to be completed later.
2. **Given** an authenticated administrator creating or editing an organization's MCP configuration, **When** they provide a valid GitHub owner, distinct default production and integration branch names, an optional template repository reference, and (on edit, when authorized to view Vault secrets) an active same-organization GitHub PAT Vault credential allowed for `github.com`, **Then** the MCP configuration is saved prospectively without mutating existing repositories, displayed in the organization overview, and recorded in the activity log.
3. **Given** an authenticated administrator editing an organization's MCP settings, **When** they clear the GitHub owner, template reference, or Vault credential back to empty/none, **Then** those optional fields are stored as unset (`null`) while preserving valid distinct branch names.
4. **Given** an authenticated administrator editing an organization's MCP settings, **When** they submit identical effective production and integration branch names, an invalid GitHub owner format, a template reference that is not in `owner/repository` format, or a credential belonging to another organization or non-GitHub-PAT provider, **Then** the system rejects the change with clear field-level validation feedback and preserves the previous configuration.
5. **Given** a Vault credential referenced by a non-deleted organization's MCP settings (whether organization status is `active` or `inactive`), **When** an administrator attempts to revoke that credential, **Then** the system blocks revocation with a dedicated conflict reason (`bound_to_customer_mcp_config`) and records a `denied` audit entry.

---

### User Story 2 - Explicit Product Repository Pair Visibility (Product Repository + MCP Repository) (Priority: P1)

As a platform administrator managing a client's products, I want to see at a glance for each product whether both its **product repository** (production application code) and its **MCP server repository** are connected or still pending, so I immediately know which products can receive application patches, which are ready for custom MCP tool generation, and which still need an MCP server repository connected or provisioned.

**Why this priority**: Today, product and MCP repositories appear only in a flat repository table with no indication of pair completeness per product, causing operators to mistakenly attempt MCP tool generation against a production application repository.

**Independent Test**: Create an organization with two products — Product A linked only to a product repository and Product B linked to both a product repository and an MCP server repository — and verify the dedicated products-and-pairs section on the Clients and Repositories view shows Product A with product repository connected and MCP repository pending (with row action to connect), and Product B with both repositories connected.

**Acceptance Scenarios**:

1. **Given** a product with only a product repository registered, **When** an authorized user views the dedicated products-and-pairs section on the Clients and Repositories screen, **Then** the product row displays its product repository as connected and its MCP server repository as pending (using accessible non-color status badges), and its row action menu offers a contextual action to connect the missing MCP repository (when the user holds repository-create permission).
2. **Given** a product that already has an active MCP server repository, **When** an administrator attempts to register or restore a second active MCP server repository for that same product, **Then** the system rejects the duplicate active role with a dedicated role-conflict message distinct from duplicate Git URL conflicts so each product maintains a single unambiguous MCP server repository.
3. **Given** a product that already has an active product repository, **When** an administrator attempts to register or restore a second active product repository for that same product, **Then** the system rejects the duplicate active role with a dedicated role-conflict message.
4. **Given** an active MCP server repository that has been soft-deleted for a product, **When** an administrator registers a replacement MCP server repository for that product, **Then** the system allows the replacement without conflict.
5. **Given** a user who holds product-view permission without repository-view permission, **When** they view the products-and-pairs section, **Then** they see each product's connected/pending pair indicators without exposing repository URLs or branch details.

---

### User Story 3 - Register Repositories With Pre-Filled Organization Defaults and Complete Access Controls (Priority: P2)

As a platform administrator registering a repository for a product in the separate repository registration modal, I want the form to pre-fill branch names and Vault credential from the organization's MCP settings when the selected role is MCP server, and allow selecting the Vault credential and allowed paths directly in the modal, so registering either repository of a product pair is complete and error-free.

**Why this priority**: Closing the missing credential and allowed-path inputs in the repository modal and pre-filling organization MCP defaults removes manual rework and ensures repositories registered through the UI are immediately usable for scanning, product patches, and MCP tool generation.

**Independent Test**: Open the repository registration modal from a product's pending MCP repository action whose organization has MCP defaults configured; verify organization, product, and MCP server role are pre-selected, initial focus lands on the Git URL input, production branch, integration branch, and Vault credential are pre-filled automatically, and submitting registers the repository cleanly; repeat for a product repository specifying allowed paths and verify both persist accurately.

**Acceptance Scenarios**:

1. **Given** an organization with saved MCP defaults (production branch, integration branch, and Vault GitHub credential), **When** an administrator opens the repository registration modal from a product's pending MCP slot action, **Then** the organization, product, and MCP server role are pre-selected (remaining editable), initial focus moves to the Git URL field, and the production branch, integration branch, and Vault credential fields are pre-filled from the organization's defaults.
2. **Given** an administrator registering a product repository (`product_app`), **When** they select that role, **Then** the allowed-paths input is visible alongside forbidden paths and the organization-scoped Vault credential selector, and submitting persists all fields accurately.
3. **Given** an administrator switching the role inside the repository registration modal from `product_app` to `mcp_server`, **When** the role changes, **Then** the allowed-paths input is hidden and cleared, and any untouched branch or credential fields adopt the selected organization's MCP defaults without overwriting fields the user has already modified.
4. **Given** an administrator switching the organization inside the repository registration modal after defaults were pre-filled, **When** the organization changes, **Then** dependent product and Vault credential selections reset immediately and MCP defaults re-sync to the newly selected organization.

---

### Edge Cases

- What happens when an organization is created before any Vault secrets exist? Organization creation MUST succeed without requiring a Vault credential (the credential field is available in the organization MCP configuration modal once created); when an organization has zero eligible active GitHub PAT secrets, the Vault credential selector stays usable with an explicit none option and a non-blocking helper note linked via `aria-describedby`.
- What happens when an administrator with organization-edit or repository-create permission lacks Vault view permission (`secretos:ver`)? They MUST still be able to edit non-secret organization MCP fields (GitHub owner, template repository, branch defaults) or register a repository without a secret; the Vault credential selector renders an explicit localized unavailable notice instead of failing the modal, and the server rejects any attempt to bind a non-null credential without Vault view permission on that organization.
- What happens when a soft-deleted organization that previously referenced a Vault credential is restored after that credential was revoked? Restoring the organization MUST automatically clear its `mcpSecretRefId` to `null` rather than resurrecting a dangling reference to a revoked secret.
- What happens when a Vault credential bound to an organization's MCP defaults is rotated? The organization's MCP configuration MUST continue referencing the same logical credential without requiring manual re-binding.
- What happens when an administrator updates only one branch (for example, changing `mcpProductionBranch` to `testing` while `mcpIntegrationBranch` is persisted as `testing`)? Validation MUST compare the effective merged pair `(requested ?? persisted)` and reject identical branches.
- What happens when an organization's MCP template reference includes a protocol, URL, credentials, whitespace, or path traversal? Validation MUST accept only the normalized `owner/repository` identifier format.
- What happens when a user without organization edit permission views the Clients and Repositories screen or invokes the MCP configuration update directly? The UI MUST hide the MCP configuration action and the server MUST deny the mutation and emit `authz.access_denied`.
- What happens when legacy products already exist in the database without an MCP repository, or when an existing environment contains duplicate active `(product, role)` rows? Legacy products without an MCP repository render cleanly with MCP status marked pending; any pre-existing duplicate active `(product, role)` rows cause schema migration to fail fast for manual cleanup rather than silently soft-deleting customer data.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST store optional organization-level MCP repository defaults on each organization: nullable target GitHub owner/organization name (`mcpGithubOwner`), nullable template repository reference (`mcpTemplateRepo`), default MCP production branch name (`mcpProductionBranch`, defaulting to `master`), default MCP integration branch name (`mcpIntegrationBranch`, defaulting to `testing`), and nullable Vault credential reference (`mcpSecretRefId`). Edits to organization MCP defaults MUST be prospective only and MUST NEVER retroactively mutate already-registered repositories.
- **FR-002**: The organization creation modal MUST preserve the separate-modal workflow using a medium scrollable dialog (`md`, 560 px) and include an optional, programmatically grouped section for initial MCP defaults (`mcpGithubOwner`, `mcpTemplateRepo`, `mcpProductionBranch`, `mcpIntegrationBranch`, excluding `mcpSecretRefId` because secrets require an existing organization). Opening the modal with default values MUST start with a clean (non-dirty) form state.
- **FR-003**: The system MUST provide a dedicated organization MCP configuration modal (`md`, 560 px) accessible from each organization's row action menu, backed by a dedicated organization MCP configuration update operation (separate from display-name/status updates) so authorized administrators can view, update, or clear (`null`) `mcpGithubOwner`, `mcpTemplateRepo`, and `mcpSecretRefId`, and update `mcpProductionBranch`/`mcpIntegrationBranch`.
- **FR-004**: The system MUST validate all organization MCP configuration fields on both client and server:
  - `mcpGithubOwner`, when non-null, MUST match valid GitHub owner naming rules (alphanumeric and single internal hyphens, 1 to 39 characters, no leading or trailing hyphens).
  - `mcpTemplateRepo`, when non-null, MUST match `owner/repository` (valid GitHub owner followed by `/` and 1 to 100 valid GitHub repository characters `[A-Za-z0-9._-]`, excluding `.` and `..`, with no protocol, whitespace, or credentials).
  - `mcpProductionBranch` and `mcpIntegrationBranch` MUST match valid Git branch naming rules and their effective merged pair `(requested ?? persisted)` MUST differ from each other.
  - `mcpSecretRefId`, when non-null, MUST reference an active Vault credential belonging to the same organization with `providerType === "github_pat"` and `allowedHost === "github.com"`, and binding a non-null credential MUST require Vault view permission on that organization.
- **FR-005**: The Vault revocation rules MUST prevent revoking any credential referenced by any non-deleted organization (`deletedAt IS NULL`, regardless of whether organization `status` is `active` or `inactive`), returning a dedicated conflict reason (`bound_to_customer_mcp_config`) distinct from repository bindings and explicitly recording `vault.secret_revoked` with `result: "denied"`, `customerId`, `secretRefId`, and `reason`. Soft-deleting an organization releases the binding lock; restoring a soft-deleted organization MUST automatically clear `mcpSecretRefId` if the referenced credential is no longer active.
- **FR-006**: The system MUST enforce at most one active product repository (`product_app`) and at most one active MCP server repository (`mcp_server`) per product across both repository registration and soft-delete restore, returning a dedicated role-conflict error distinct from duplicate Git URL conflicts. Registering a replacement repository for a role MUST succeed once the prior repository for that `(product, role)` is soft-deleted.
- **FR-007**: The Clients and Repositories screen MUST include a dedicated flat section for products and their repository pairs positioned between the Clients section and the Repositories section, backed by a paginated product list that embeds lightweight pair-status summaries in a single query (no N+1 lookups, no cross-table pagination drift), with a client filter and localized empty/filtered-empty states. Each product row MUST display connected or pending status indicators (using accessible non-color cues) for both `product_app` and `mcp_server`, and expose contextual connect actions for pending slots in the row's action menu (gated by repository-create permission, returning focus to the row's action trigger on close).
- **FR-008**: Opening the repository registration modal from a product's pending-slot action MUST pre-select the organization, product, and missing role (`product_app` or `mcp_server`) in editable initial defaults with clean initial dirty state and initial focus on the Git URL input. When the selected role is `mcp_server`, production branch, integration branch, and Vault credential MUST pre-fill from the organization's MCP defaults; switching organization MUST reset dependent product, credential, and defaults; switching role to `mcp_server` MUST apply org defaults only to untouched fields and clear `allowedPaths`.
- **FR-009**: The repository registration modal MUST conditionally display the optional allowed-paths input when `repoRole === "product_app"` (hiding and clearing it when `repoRole === "mcp_server"`), and include an organization-scoped Vault credential selector (with an explicit none option and non-blocking empty/no-permission helper) alongside forbidden paths. Both UI and server MUST prevent cross-tenant product or credential binding, and binding a non-null credential MUST verify Vault view permission on that organization.
- **FR-010**: All organization MCP configuration and product-pair reads and mutations MUST enforce server-side authorization and customer-scope isolation (deny by default): viewing organizations and MCP settings requires `clients:ver`, creating requires `clients:crear`, updating MCP settings requires `clients:editar`, viewing product pair presence requires `productos:ver`, viewing embedded repository URL/branch metadata requires `repositorios:ver`, and registering repositories requires `repositorios:crear`.
- **FR-011**: Every creation or update of an organization's MCP configuration, blocked credential revocation, and authorization denial MUST emit append-only audit records containing non-sensitive metadata only (never credential values or tokens).
- **FR-012**: All new and modified modals (organization creation, organization MCP configuration, repository registration) MUST conform to `022-form-modals` behavior and WCAG 2.2 AA accessibility, including per-field inline validation errors wired with `aria-invalid` and `aria-describedby`, programmatic `<fieldset>`/`<legend>` grouping for optional MCP defaults, focus trapping and return, dirty-state discard confirmation, busy-state lock, and post-close success toast.

### Key Entities

- **Organization (Customer)**: Client tenant entity extended with prospective MCP repository defaults: nullable `mcpGithubOwner`, nullable `mcpTemplateRepo`, defaulted `mcpProductionBranch` (`master`), defaulted `mcpIntegrationBranch` (`testing`), and nullable `mcpSecretRefId` referencing an active same-organization GitHub PAT Vault credential.
- **Product**: Client software product belonging to one organization; owns a repository pair consisting of at most one active `product_app` repository and at most one active `mcp_server` repository, surfaced as embedded pair-status slots (`productRepo` and `mcpRepo`) on product listings.
- **Repository**: Version-controlled repository belonging to one organization and one product, assigned either `product_app` or `mcp_server`, with branch policy, path boundaries (`allowedPaths`, `forbiddenPaths`), and optional Vault credential reference, subject to active `(product, role)` uniqueness on both registration and restore.
- **Vault Credential Reference**: Organization-owned, write-only encrypted secret reference bound to `github.com` (`providerType === "github_pat"` for organization MCP defaults), protected from revocation while referenced by any non-deleted organization's MCP configuration.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An administrator can create a new organization with its MCP defaults and register both a product repository and an MCP server repository for a product in under 3 minutes without encountering unguided configuration errors.
- **SC-002**: 100% of products listed across all pages in the Clients and Repositories console display an accurate connection status (connected or pending) for both their product repository and their MCP server repository in a single listing request per page, with zero N+1 lookups or cross-table pagination mismatches.
- **SC-003**: 100% of attempts to bind cross-tenant or wrong-provider credentials, duplicate an active repository role on registration or restore, use identical effective production and integration branches, or revoke a credential bound to a non-deleted organization's MCP configuration are blocked with clear localized feedback.
- **SC-004**: 100% of new and updated modals pass keyboard-only navigation, focus restoration, per-field `aria-describedby` error association, and automated WCAG 2.2 AA checks in light and dark themes with zero critical violations.
- **SC-005**: 100% of organization MCP configuration mutations and blocked credential revocations produce verifiable append-only audit records with accurate result (`success` / `denied`) and zero credential leakage in logs or UI responses.

## Assumptions

- Each client product maps to at most one active product repository and at most one active MCP server repository, matching the confirmed per-product pairing model.
- Organization-level MCP settings are optional during initial organization creation so administrators can register an organization before storing its GitHub PAT in the Vault, then bind the credential from the organization's MCP configuration modal.
- Target GitHub owner is stored per organization so teams can host MCP repositories either under MAS's GitHub organization or under a client's own GitHub organization.
- Separate modals are retained for creating an organization, editing an organization's MCP configuration, creating a product, and registering a repository, consistent with `022-form-modals`.
- Existing environments with duplicate active `(product, role)` repositories must reconcile them manually before applying the uniqueness migration (fail-fast migration policy).
- Automated creation of the remote MCP server repository in GitHub when it does not exist yet is decoupled into follow-up specification `025-mcp-repo-provisioning`, which builds directly on the organization MCP defaults and product pairing defined here.

## Eventos de bitácora

All new keys MUST be registered in the audit event catalog (`packages/contracts/src/audit/index.ts`) with translations in every declared locale (`es-CL`) and an appropriate tone (`neutral`, `success`, `warning`, or `danger`). Pure reads are omitted from audit logging. Existing repository delete (`clients.repository_deleted`) and restore (`clients.repository_restored`) audit entries remain unchanged.

| Event Key | Actor | Affected Person / Subject | Result | Safe Metadata | Tone |
| --- | --- | --- | --- | --- | --- |
| `clients.customer_created` *(existing, metadata extended)* | Administrator | Organization (`Customer`) | `success` | `customerId`, `slug`, `hasMcpDefaults`, `mcpGithubOwner` | `success` |
| `clients.customer_mcp_config_updated` *(new)* | Administrator | Organization (`Customer`) | `success` | `customerId`, `mcpGithubOwner`, `mcpTemplateRepo`, `mcpProductionBranch`, `mcpIntegrationBranch`, `hasMcpSecretRef` | `neutral` |
| `clients.repository_registered` *(existing, metadata aligned)* | Administrator | Repository | `success` | `customerId`, `productId`, `repositoryId`, `repoRole`, `hasSecretRef` | `success` |
| `vault.secret_revoked` *(existing, explicit denied path)* | Administrator | SecretReference | `denied` | `customerId`, `secretRefId`, `reason` (`bound_to_customer_mcp_config`) | `warning` |
| `authz.access_denied` *(existing)* | Authenticated User | Organization / Secret / Repository | `denied` | `permission`, `customerId` | `danger` |

## User-Facing Copy

**Product Locale**: `es-CL`

| Context / Surface | String Key (if known) | Literal Text |
| --- | --- | --- |
| Organization form: MCP defaults section heading | `clients.mcpConfig.sectionTitle` | "Configuración de repositorios MCP (opcional)" |
| Organization form: MCP defaults section helper | `clients.mcpConfig.sectionHint` | "Define la organización GitHub, ramas y plantilla por defecto para los servidores MCP de sus productos." |
| Organization table: unconfigured MCP indicator | `clients.mcpConfig.status.unconfigured` | "Sin configurar" |
| Organization row action: open MCP settings modal | `clients.actions.configureMcp` | "Configurar MCP" |
| Organization MCP modal title | `clients.mcpConfig.title` | "Configuración MCP de {{name}}" |
| Organization MCP modal submit button | `clients.mcpConfig.save` | "Guardar configuración MCP" |
| Organization MCP field: GitHub owner | `clients.mcpConfig.fields.githubOwner` | "Organización o dueño en GitHub" |
| Organization MCP field: template repository | `clients.mcpConfig.fields.templateRepo` | "Repositorio plantilla MCP (owner/repo, opcional)" |
| Organization MCP field: default production branch | `clients.mcpConfig.fields.productionBranch` | "Rama de producción MCP por defecto" |
| Organization MCP field: default integration branch | `clients.mcpConfig.fields.integrationBranch` | "Rama de integración MCP por defecto" |
| Organization MCP field: Vault GitHub credential | `clients.mcpConfig.fields.secretRef` | "Credencial GitHub (Bóveda)" |
| Organization MCP field: explicit none option | `clients.mcpConfig.fields.noSecret` | "Sin credencial (ninguna)" |
| Organization MCP helper: zero eligible secrets | `clients.mcpConfig.fields.noEligibleSecrets` | "Este cliente aún no tiene credenciales GitHub PAT activas en la Bóveda. Puedes asignarla más tarde." |
| Organization MCP helper: missing Vault view permission | `clients.mcpConfig.fields.secretPermissionRequired` | "No tienes permiso para ver secretos de la Bóveda; puedes editar los demás campos MCP." |
| Organization MCP toast on update | `toast.updated.customerMcpConfig` | "Configuración MCP actualizada" |
| Organization MCP validation: invalid GitHub owner | `clients.mcpConfig.validation.invalidGithubOwner` | "Ingresa un nombre válido de organización o usuario de GitHub." |
| Organization MCP validation: invalid template repo | `clients.mcpConfig.validation.invalidTemplateRepo` | "Usa el formato owner/repositorio sin protocolo ni credenciales." |
| Organization MCP validation: invalid branch name | `clients.mcpConfig.validation.invalidBranch` | "Ingresa un nombre de rama Git válido." |
| Organization MCP validation: same branches | `clients.mcpConfig.validation.sameBranch` | "La rama de producción y la de integración MCP deben ser distintas." |
| Organization MCP validation: incompatible secret | `clients.mcpConfig.validation.incompatibleSecret` | "Selecciona una credencial GitHub PAT activa de este cliente autorizada para github.com." |
| Products section heading | `products.title` | "Productos y pares de repositorios" |
| Products empty state title | `products.emptyTitle` | "Aún no hay productos" |
| Products empty state description | `products.empty` | "Crea un producto desde el menú de acciones de un cliente para vincular sus repositorios." |
| Products filter: by customer | `products.filterCustomer` | "Filtrar por cliente" |
| Product table column: customer | `products.fields.customer` | "Cliente" |
| Product table column: product name | `products.fields.product` | "Producto" |
| Product table column: product repository status | `products.fields.productRepo` | "Repo del producto" |
| Product table column: MCP server repository status | `products.fields.mcpRepo` | "Repo servidor MCP" |
| Product pair status badge: connected | `products.repoStatus.connected` | "Conectado" |
| Product pair status badge: pending | `products.repoStatus.pending` | "Pendiente" |
| Product row action: connect product repo | `products.actions.connectProductRepo` | "Conectar repo de producto" |
| Product row action: connect existing MCP repo | `products.actions.connectMcpRepo` | "Conectar repo MCP" |
| Repository form field: allowed paths | `repos.fields.allowedPaths` | "Rutas permitidas (separadas por coma)" |
| Repository form helper: allowed paths | `repos.fields.allowedPathsHint` | "Opcional. Limita las carpetas que la fábrica puede modificar en cambios de producto." |
| Repository form field: Vault credential | `repos.fields.secretRef` | "Credencial Git (Bóveda)" |
| Repository form option: no Vault credential | `repos.fields.noSecret` | "Sin credencial (ninguna)" |
| Repository validation: duplicate active role per product | `repos.validation.duplicateRole` | "Este producto ya tiene un repositorio activo con ese rol." |
| Vault revoke blocked by org MCP config | `vault.revokeBlockedByCustomerMcp` | "No se puede revocar: la configuración MCP de la organización usa este secreto." |
| Audit filter label: org MCP config updated | `activity.events.clients.customer_mcp_config_updated` | "Configuración MCP de cliente actualizada" |

## Criterios de aceptación

- **AC-01**: Given an authenticated administrator with organization creation permission, when they submit the organization creation modal with valid identifier, display name, and optional MCP defaults (GitHub owner, template repository, distinct production and integration branches), then the organization is persisted with those MCP defaults (and starts clean/non-dirty on open), existing repositories are untouched, and `clients.customer_created` is recorded with safe metadata and no credentials.
- **AC-02**: Given an existing organization, when an administrator with organization-edit and Vault-view permissions opens the organization MCP configuration modal from the organization's row actions, updates the GitHub owner, template repository, branch defaults, and binds (or clears to `null`) an active same-organization GitHub PAT Vault credential, then the settings are persisted prospectively across reloads and emit `clients.customer_mcp_config_updated`.
- **AC-03**: Given an administrator submitting organization MCP settings with an invalid GitHub owner, a template reference containing a URL/protocol or path traversal, an invalid branch name, identical effective production and integration branches (including single-branch partial edits), or a Vault credential belonging to another organization, non-`github_pat` provider, or non-`github.com` host, when validated, then the change is rejected with localized field-level errors and existing settings remain unchanged.
- **AC-04**: Given a Vault credential referenced by a non-deleted organization's MCP configuration (active or inactive), when an administrator attempts to revoke that credential, then revocation is denied with conflict reason `bound_to_customer_mcp_config` and emits `vault.secret_revoked` with `result: "denied"`; once the organization is soft-deleted, revocation succeeds, and restoring that organization automatically clears `mcpSecretRefId` if the secret is no longer active.
- **AC-05**: Given a product that already has an active repository of role `product_app` or `mcp_server`, when an administrator attempts to register or restore another active repository with the same product and role, then the operation is rejected with the dedicated role-conflict error (distinct from duplicate Git URL errors); if the existing repository is soft-deleted, registering a replacement for that role succeeds.
- **AC-06**: Given an organization with products in the Clients and Repositories view, when the dedicated products-and-pairs section renders, then every product displays connected/pending indicators (with accessible non-color cues) for both `product_app` and `mcp_server` loaded in a single paginated product query (with client filter and empty state), exposes pending-slot connect actions in the row menu for users with repository-create permission, and withholds repository URL/branch details when the viewer lacks repository-view permission.
- **AC-07**: Given an organization with configured MCP defaults, when an administrator activates the pending MCP repository action on one of its products, then the repository registration modal opens with organization, product, and `mcp_server` role pre-selected (editable, clean initial dirty state, initial focus on Git URL) and with production branch, integration branch, and Vault credential pre-filled; changing organization resets dependent fields and switching roles preserves user-modified fields while clearing `allowedPaths` on `mcp_server`.
- **AC-08**: Given an administrator registering a repository through the repository registration modal, when `product_app` is selected they can enter allowed paths alongside forbidden paths and select an active same-organization GitHub Vault credential (or leave it unbound), when `mcp_server` is selected `allowedPaths` is hidden and cleared, and cross-tenant credentials or binding without Vault view permission are rejected on the server.
- **AC-09**: Given a user without organization-edit permission, when they view the Clients and Repositories screen or attempt to update an organization's MCP configuration directly, then the UI hides the configuration action and the server denies the mutation with `authz.access_denied`; given a user with organization-edit permission lacking Vault view permission, they can still update non-secret MCP fields while the credential selector shows a localized unavailable notice.
- **AC-10**: Given the extended organization creation modal (`md`), the organization MCP configuration modal (`md`), and the updated repository registration modal (`md`), when tested with keyboard navigation and automated accessibility checks in light and dark themes, then programmatic field grouping, per-field `aria-invalid`/`aria-describedby` error wiring, focus trapping, focus restoration, dirty-state discard confirmation, and WCAG 2.2 AA compliance pass with zero critical violations.
