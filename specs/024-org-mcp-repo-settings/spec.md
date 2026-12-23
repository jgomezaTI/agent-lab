# Feature Specification: Organization MCP Repository Settings and Product Repository Pairing

**Feature Branch**: `024-org-mcp-repo-settings`
**Created**: 2026-12-23
**Status**: Draft
**Depends On**: `014-mas-nestjs-react-mcp-catalog-foundation`, `022-form-modals`
**Input**: User description: "An organization has both its product repository (deployed to production) and a dedicated client MCP server repository per product. Update organization onboarding and management to store organization-level MCP repository configuration directly within the organization creation and profile modals (keeping separate modals for organization, product, and repository), and make each product's pair of repositories (product repository and MCP server repository) explicit and easy to manage."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Configure MCP Repository Defaults When Creating or Editing an Organization (Priority: P1)

As a platform administrator onboarding a new client organization, I want to configure the organization's default MCP repository settings (target GitHub organization/owner, optional template repository reference, default production and integration branch names, and Vault credential reference for GitHub) directly inside the organization creation modal and edit them later in an organization settings modal, so every product created under that organization inherits consistent, secure MCP repository conventions without re-entering them every time.

**Why this priority**: Organizations cannot reliably standardize or prepare automated creation of per-product MCP repositories without first persisting their target GitHub owner, branch policy, template preference, and Vault credential binding at the organization level.

**Independent Test**: Open the "New client" modal, enter the organization identifier, display name, and optional MCP settings (GitHub owner, template reference, production/integration branches), save, and verify the organization is created with those MCP defaults persisted and editable through the organization's settings modal without touching any product or repository records.

**Acceptance Scenarios**:

1. **Given** an authenticated administrator with organization creation permission, **When** they create a new organization providing only the required identifier and display name, **Then** the organization is created with MCP defaults empty/unconfigured and ready to be completed later.
2. **Given** an authenticated administrator creating or editing an organization, **When** they provide a valid GitHub owner, distinct default production and integration branch names, an optional template repository reference, and a Vault GitHub credential belonging to that organization, **Then** the MCP configuration is saved, displayed in the organization overview, and recorded in the activity log.
3. **Given** an authenticated administrator editing an organization's MCP settings, **When** they submit an identical production and integration branch name, an invalid GitHub owner format, a template reference that is not in `owner/repository` format, or a credential belonging to another organization, **Then** the system rejects the change with clear field-level validation feedback and preserves the previous configuration.
4. **Given** a Vault credential referenced by an organization's MCP settings, **When** an administrator attempts to revoke that credential, **Then** the system blocks revocation while the credential remains bound to the organization's MCP configuration.

---

### User Story 2 - Explicit Product Repository Pair Visibility (Product Repository + MCP Repository) (Priority: P1)

As a platform administrator managing a client's products, I want to see at a glance for each product whether both its **product repository** (production application code) and its **MCP server repository** are linked or still pending, so I immediately know which products can receive application patches, which are ready for custom MCP tool generation, and which still need an MCP server repository connected or provisioned.

**Why this priority**: Today, product and MCP repositories appear only in a flat repository table with no indication of pair completeness per product, causing operators to mistakenly attempt MCP tool generation against a production application repository.

**Independent Test**: Create an organization with two products — Product A linked only to a product repository and Product B linked to both a product repository and an MCP server repository — and verify the Clients and Repositories view shows Product A with product repository connected and MCP repository marked pending, and Product B with both repositories connected.

**Acceptance Scenarios**:

1. **Given** a product with only a product repository registered, **When** an authorized user views the organization's products and repositories, **Then** the product clearly indicates its product repository is connected and its MCP server repository is pending, with a direct action to connect or create the missing MCP repository.
2. **Given** a product that already has an active MCP server repository, **When** an administrator attempts to register a second active MCP server repository for that same product, **Then** the system rejects the duplicate active MCP repository with a clear conflict message so each product maintains a single unambiguous MCP server repository.
3. **Given** a product that already has an active product repository, **When** an administrator attempts to register a second active product repository for that same product, **Then** the system rejects the duplicate active product repository with a clear conflict message so each product maintains a single unambiguous product repository.
4. **Given** an active MCP server repository that has been soft-deleted for a product, **When** an administrator registers a replacement MCP server repository for that product, **Then** the system allows the replacement without conflict.

---

### User Story 3 - Register Repositories With Pre-Filled Organization Defaults and Complete Access Controls (Priority: P2)

As a platform administrator registering a repository for a product in the separate repository modal, I want the form to pre-fill branch names and Vault credential from the organization's MCP settings when the selected role is MCP server, and allow selecting the Vault credential and allowed paths directly in the modal, so registering either repository of a product pair is complete and error-free.

**Why this priority**: Closing the missing credential and allowed-path inputs in the repository modal and pre-filling organization MCP defaults removes manual rework and ensures repositories registered through the UI are immediately usable for scanning, product patches, and MCP tool generation.

**Independent Test**: Open the repository registration modal for a product whose organization has MCP defaults configured, select the MCP server role, verify the production branch, integration branch, and Vault credential pre-populate automatically, and submit a valid repository registration; repeat for a product repository specifying allowed paths and verify both persist accurately.

**Acceptance Scenarios**:

1. **Given** an organization with saved MCP defaults (production branch, integration branch, and Vault GitHub credential), **When** an administrator opens the "New repository" modal and selects that organization, product, and the MCP server role, **Then** the production branch, integration branch, and Vault credential fields are pre-filled from the organization's defaults while remaining editable before submission.
2. **Given** an administrator registering a product repository, **When** they enter allowed paths, forbidden paths, and select an active GitHub Vault credential belonging to the same organization, **Then** the repository is registered with all fields persisted and ready for scanning and governed code changes.
3. **Given** an administrator opening the repository modal from a specific product's pending slot action, **When** the modal opens, **Then** the organization, product, and corresponding missing role (product repository or MCP server repository) are pre-selected automatically.

---

### Edge Cases

- What happens when an organization is created before any Vault secrets exist? Organization creation MUST succeed without requiring a Vault credential; the administrator can select and bind the Vault credential later via the organization's MCP configuration modal once the secret is stored in the Vault.
- What happens when an administrator switches the organization in the repository modal after defaults were pre-filled? All dependent selections (product, Vault credential, and default branches) MUST reset to match the newly selected organization so credentials or products from one tenant can never be submitted under another.
- What happens when an organization's MCP default template reference points to a private or non-existent host, or includes a protocol/credentials? Template references MUST accept only the normalized `owner/repository` identifier format (no URLs, no embedded tokens, no path traversal).
- What happens when a Vault credential bound to an organization's MCP defaults is rotated? The organization's MCP configuration MUST continue referencing the same logical credential without requiring manual re-binding.
- What happens when a user without organization edit permission views the Clients and Repositories screen? The "Configure MCP" action MUST be hidden in the UI and denied on the server if invoked directly.
- What happens when legacy products already exist in the database without an MCP repository? They MUST render cleanly with MCP repository status marked as pending, requiring no manual data backfill to keep operating in product-change mode.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST allow storing optional organization-level MCP repository defaults on each organization: target GitHub owner/organization name, optional template repository reference (`owner/repository`), default MCP production branch name (defaulting to `master`), default MCP integration branch name (defaulting to `testing`), and optional Vault credential reference for GitHub operations.
- **FR-002**: The organization creation modal MUST preserve the existing separate-modal workflow while including an optional section to configure the organization's MCP defaults (GitHub owner, template repository reference, and default production/integration branches).
- **FR-003**: The system MUST provide a dedicated organization MCP configuration modal accessible from each organization's row actions so authorized administrators can view and update the organization's MCP defaults, including binding or clearing an active GitHub Vault credential belonging to that organization.
- **FR-004**: The system MUST validate all organization MCP configuration fields on both client and server:
  - GitHub owner MUST match valid GitHub organization/user naming rules (alphanumeric and single internal hyphens, 1 to 39 characters, no leading/trailing hyphens).
  - Template repository reference, when provided, MUST match `owner/repository` with valid GitHub owner and repository name characters, containing no protocol, whitespace, credentials, or path traversal segments.
  - Default MCP production branch and default MCP integration branch MUST be valid Git branch names and MUST differ from each other.
  - Vault credential reference, when provided, MUST reference an active credential belonging to the same organization whose allowed host permits GitHub (`github.com`).
- **FR-005**: The Vault revocation rules MUST prevent revoking any credential that is currently referenced by an active organization's MCP configuration, returning a clear conflict explanation matching existing repository-binding protections.
- **FR-006**: The system MUST enforce at most one active product repository (`product_app`) and at most one active MCP server repository (`mcp_server`) per product, allowing a new repository of that role only when no non-deleted repository with the same product and role exists.
- **FR-007**: The Clients and Repositories screen MUST display per-product repository pair status so authorized users can see, for every product, whether its product repository and its MCP server repository are connected or pending, and trigger contextual actions to connect an existing repository for either missing slot.
- **FR-008**: Opening the repository registration modal from a product's missing-slot action MUST pre-select the organization, product, and missing role (`product_app` or `mcp_server`), and when the role is `mcp_server`, pre-fill production branch, integration branch, and Vault credential from the organization's MCP defaults.
- **FR-009**: The repository registration modal MUST allow authorized users to select an active GitHub Vault credential belonging to the chosen organization and specify allowed paths (for product repositories) in addition to forbidden paths, while maintaining strict tenant scoping so only credentials and products of the selected organization are selectable.
- **FR-010**: All organization MCP configuration reads and mutations MUST enforce server-side authorization and customer-scope isolation (deny by default; creating requires organization create permission, updating MCP settings requires organization edit permission, viewing requires organization view permission).
- **FR-011**: Every creation or update of an organization's MCP configuration MUST emit an append-only audit log event containing non-sensitive metadata only (never credential values or tokens).
- **FR-012**: All modals introduced or extended by this feature MUST follow the project's established modal interaction, accessibility, keyboard focus, dirty-state discard confirmation, loading-state lock, and error-handling behavior established in `022-form-modals`.

### Key Entities

- **Organization (Customer)**: Client tenant entity extended with optional MCP repository defaults: target GitHub owner, optional template repository reference, default MCP production branch, default MCP integration branch, and optional reference to an organization-owned GitHub Vault credential.
- **Product**: Client software product belonging to one organization; conceptually owns a repository pair consisting of at most one active product repository and at most one active MCP server repository.
- **Repository**: Version-controlled repository belonging to one organization and one product, assigned either the product application role or the MCP server role, with branch policy, path boundaries (allowed and forbidden paths), and optional Vault credential reference.
- **Vault Credential Reference**: Organization-owned, write-only encrypted secret reference bound to a permitted Git host (`github.com`), reusable across the organization's MCP defaults and its repositories without ever exposing raw credential values.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An administrator can create a new organization with its MCP defaults and register both a product repository and an MCP server repository for a product in under 3 minutes without encountering unguided configuration errors.
- **SC-002**: 100% of products listed in the Clients and Repositories console display an accurate connection status (connected or pending) for both their product repository and their MCP server repository, eliminating ambiguity before starting tool generation.
- **SC-003**: 100% of attempts to bind cross-tenant credentials, duplicate an active repository role for the same product, use identical production and integration branches, or revoke a credential still bound to an organization's MCP configuration are blocked with clear localized feedback.
- **SC-004**: 100% of new and updated modals pass keyboard-only navigation, focus restoration, and automated accessibility checks with zero critical violations.
- **SC-005**: 100% of organization MCP configuration changes produce a verifiable audit record containing actor, organization identifier, and changed non-sensitive settings, with zero credential leakage in logs or UI responses.

## Assumptions

- Each client product maps to at most one active product repository and at most one active MCP server repository, matching the confirmed per-product pairing model.
- Organization-level MCP settings are optional during initial organization creation so administrators can register an organization before creating its GitHub Vault credential, and complete or adjust the MCP settings afterward from the organization's configuration modal.
- Because different clients may host repositories either under MAS's GitHub organization or under the client's own GitHub organization, the target GitHub owner is stored per organization rather than hardcoded globally.
- Separate modals are retained for creating an organization, editing an organization's MCP configuration, creating a product, and registering a repository, consistent with `022-form-modals` and user preference.
- Automated creation of the remote MCP server repository in GitHub when it does not exist yet is intentionally decoupled into a dedicated follow-up specification (`025-mcp-repo-provisioning`) that builds directly on the organization MCP defaults and product pairing defined here.

## Eventos de bitácora

All new keys MUST be registered in the audit event catalog (`packages/contracts/src/audit/index.ts`) with translations in every declared locale (`es-CL`) and an appropriate tone (`neutral`, `success`, `warning`, or `danger`). Pure reads are omitted from audit logging.

| Event Key | Actor | Affected Person / Subject | Result | Safe Metadata | Tone |
| --- | --- | --- | --- | --- | --- |
| `clients.customer_created` *(existing)* | Administrator | Organization (`Customer`) | `success` | `customerId`, `slug`, `hasMcpDefaults`, `mcpGithubOwner` | `success` |
| `clients.customer_mcp_config_updated` *(new)* | Administrator | Organization (`Customer`) | `success` | `customerId`, `mcpGithubOwner`, `mcpTemplateRepo`, `mcpProductionBranch`, `mcpIntegrationBranch`, `hasMcpSecretRef` | `neutral` |
| `clients.repository_registered` *(existing)* | Administrator | Repository | `success` | `customerId`, `productId`, `repositoryId`, `repoRole`, `gitUrl` | `success` |
| `vault.secret_revoked` *(existing, blocked path)* | Administrator | SecretReference | `denied` | `customerId`, `secretRefId`, `reason` (`bound_to_customer_mcp_config`) | `warning` |

## User-Facing Copy

**Product Locale**: `es-CL`

| Context / Surface | String Key (if known) | Literal Text |
| --- | --- | --- |
| Organization form: MCP defaults section heading | `clients.mcpConfig.sectionTitle` | "Configuración de repositorios MCP (opcional)" |
| Organization form: MCP defaults section helper | `clients.mcpConfig.sectionHint` | "Define la organización GitHub, ramas y plantilla por defecto para los servidores MCP de sus productos." |
| Organization row action: open MCP settings modal | `clients.actions.configureMcp` | "Configurar MCP" |
| Organization MCP modal title | `clients.mcpConfig.title` | "Configuración MCP de {{name}}" |
| Organization MCP modal submit button | `clients.mcpConfig.save` | "Guardar configuración MCP" |
| Organization MCP field: GitHub owner | `clients.mcpConfig.fields.githubOwner` | "Organización o dueño en GitHub" |
| Organization MCP field: template repository | `clients.mcpConfig.fields.templateRepo` | "Repositorio plantilla MCP (owner/repo, opcional)" |
| Organization MCP field: default production branch | `clients.mcpConfig.fields.productionBranch` | "Rama de producción MCP por defecto" |
| Organization MCP field: default integration branch | `clients.mcpConfig.fields.integrationBranch` | "Rama de integración MCP por defecto" |
| Organization MCP field: Vault GitHub credential | `clients.mcpConfig.fields.secretRef` | "Credencial GitHub (Bóveda)" |
| Organization MCP toast on update | `toast.updated.customerMcpConfig` | "Configuración MCP actualizada" |
| Organization MCP validation: invalid GitHub owner | `clients.mcpConfig.validation.invalidGithubOwner` | "Ingresa un nombre válido de organización o usuario de GitHub." |
| Organization MCP validation: invalid template repo | `clients.mcpConfig.validation.invalidTemplateRepo` | "Usa el formato owner/repositorio sin protocolo ni credenciales." |
| Organization MCP validation: same branches | `clients.mcpConfig.validation.sameBranch` | "La rama de producción y la de integración MCP deben ser distintas." |
| Organization MCP validation: incompatible secret | `clients.mcpConfig.validation.incompatibleSecret` | "Selecciona una credencial activa de este cliente autorizada para github.com." |
| Products section heading | `products.title` | "Productos y pares de repositorios" |
| Product table column: product repository status | `products.fields.productRepo` | "Repo del producto" |
| Product table column: MCP server repository status | `products.fields.mcpRepo` | "Repo servidor MCP" |
| Product pair status badge: connected | `products.repoStatus.connected` | "Conectado" |
| Product pair status badge: pending | `products.repoStatus.pending` | "Pendiente" |
| Product row action: connect product repo | `products.actions.connectProductRepo` | "Conectar repo de producto" |
| Product row action: connect existing MCP repo | `products.actions.connectMcpRepo` | "Conectar repo MCP" |
| Repository form field: allowed paths | `repos.fields.allowedPaths` | "Rutas permitidas (separadas por coma)" |
| Repository form field: Vault credential | `repos.fields.secretRef` | "Credencial Git (Bóveda)" |
| Repository validation: duplicate active role per product | `repos.validation.duplicateRole` | "Este producto ya tiene un repositorio activo con ese rol." |
| Vault revoke blocked by org MCP config | `vault.revokeBlockedByCustomerMcp` | "No se puede revocar: la configuración MCP de la organización usa este secreto." |
| Audit filter label: org MCP config updated | `activity.events.clients.customer_mcp_config_updated` | "Configuración MCP de cliente actualizada" |

## Criterios de aceptación

- **AC-01**: Given an authenticated administrator with organization creation permission, when they submit the organization creation modal with valid identifier, display name, and optional MCP defaults (GitHub owner, template repository, distinct production and integration branches), then the organization is persisted with those MCP defaults and an audit event is recorded without exposing any credentials.
- **AC-02**: Given an existing organization, when an administrator opens the organization MCP configuration modal from the organization's row actions, updates the GitHub owner, template repository, branch defaults, and binds an active GitHub Vault credential of that same organization, then the settings are saved, persisted across reloads, and emit `clients.customer_mcp_config_updated`.
- **AC-03**: Given an administrator submitting organization MCP settings with an invalid GitHub owner, a template reference containing a URL/protocol or path traversal, identical production and integration branches, or a Vault credential belonging to another organization or non-GitHub host, when the request is validated, then it is rejected with localized field-level errors and existing settings remain unchanged.
- **AC-04**: Given a Vault credential currently referenced by an organization's MCP configuration, when an administrator attempts to revoke that credential, then revocation is denied with a clear conflict message and a denied audit entry is recorded.
- **AC-05**: Given a product that already has an active repository of role `product_app` or `mcp_server`, when an administrator attempts to register another active repository with the same product and role, then registration is rejected as a conflict; if the existing repository is soft-deleted, registering a replacement for that role succeeds.
- **AC-06**: Given an organization with products in the Clients and Repositories view, when rendered, then every product displays the connection status of both its product repository and its MCP server repository (connected or pending) and exposes contextual actions for any pending slot.
- **AC-07**: Given an organization with configured MCP defaults, when an administrator activates the pending MCP repository action on one of its products, then the repository registration modal opens with the organization, product, and MCP server role pre-selected and with production branch, integration branch, and Vault credential pre-filled from the organization's defaults.
- **AC-08**: Given an administrator registering a repository through the repository modal, when they select an organization-scoped GitHub Vault credential and specify allowed paths (for a product repository) alongside forbidden paths, then both are persisted and cross-tenant credentials are not offered and are rejected by the server.
- **AC-09**: Given a user without organization edit permission, when they view the Clients and Repositories view or attempt to update an organization's MCP configuration directly, then the UI hides the configuration action and the server denies the mutation.
- **AC-10**: Given the extended organization modal, the new organization MCP configuration modal, and the updated repository modal, when tested with keyboard navigation and automated accessibility checks in light and dark themes, then focus trapping, focus return, dirty-state discard confirmation, and WCAG 2.2 AA compliance pass with zero critical violations.
