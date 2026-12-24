import { ForbiddenException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { CLIENT_MESSAGES } from "@agentlab/contracts/clients";
import type { Page } from "@agentlab/contracts/pagination";
import { VAULT_MESSAGES, defaultAllowedHost, hostAllowed } from "@agentlab/contracts/vault";
import type {
  ProviderType,
  SecretCreate,
  SecretListQuery,
  SecretStatus,
  SecretTestResult,
  SecretView,
} from "@agentlab/contracts/vault";
import { isoOrNull, pageWindow, rethrowConflict, toPage } from "../../http/page.js";
import { ConflictProblem, ValidationProblem } from "../../http/problem.js";
import { PrefixViolationError } from "../aws-secrets/index.js";
import { ensureCustomer, ensureRecord, scopeWhere, type TenantContext } from "../authz/index.js";
import { SystemClock, SystemIdGenerator } from "../platform/index.js";
import { SecretBindingRegistry } from "./secret-bindings.service.js";
import { SECRET_STORE_PORT, type SecretLocation, type SecretStorePort } from "./secret-store.token.js";
import { VaultRepository, type SecretRow, type StoredSecret } from "./vault.repository.js";
import type { SealedSecret } from "./vault.token.js";

/** Rotation result carries the previous version for the audit metadata. */
export type RotatedSecretView = SecretView & { readonly previousVersion: number };

function toSecretView(row: SecretRow): SecretView {
  return {
    id: row.id,
    customerId: row.customerId,
    name: row.name,
    providerType: row.providerType as ProviderType,
    secretKeyPath: row.secretKeyPath,
    allowedHost: row.allowedHost,
    version: row.version,
    status: row.status as SecretStatus,
    lastRotatedAt: isoOrNull(row.lastRotatedAt),
    createdAt: row.createdAt.toISOString(),
  };
}

/** Outcome of asking the vault for a git credential. */
export type GitCredential =
  | { readonly kind: "token"; readonly token: string }
  | { readonly kind: "unavailable" }
  | { readonly kind: "host_mismatch" };

/** A secret bound to an integration: same customer, expected provider and, for outbound use, the URL's host. */
export interface BoundSecretRequest {
  readonly secretRefId: string;
  readonly customerId: string;
  readonly providerType: ProviderType;
  /** Outbound credentials only travel to this URL's host. Inbound secrets (webhooks) omit it. */
  readonly url?: string;
}

type Revealed = { readonly kind: "value"; readonly value: string } | { readonly kind: "unavailable" } | { readonly kind: "forbidden" };

const SYSTEM_ACTOR = "system:vault";
const PENDING_PATH = "pending://";

function isLive(row: SecretRow | null, customerId: string): row is SecretRow {
  return row !== null && row.status === "active" && row.customerId === customerId && row.customer.deletedAt === null;
}

function usableFor(row: SecretRow | null, customerId: string, gitUrl: string): boolean {
  return isLive(row, customerId) && hostAllowed(gitUrl, row.allowedHost);
}

function boundUsable(row: SecretRow | null, request: BoundSecretRequest): row is SecretRow {
  if (!isLive(row, request.customerId) || row.providerType !== request.providerType) return false;
  return request.url === undefined ? row.allowedHost === null : hostAllowed(request.url, row.allowedHost);
}

function unusableSecret(path = "secretRefId", message = "repos.validation.secretMismatch"): ValidationProblem {
  return new ValidationProblem([{ path, code: "custom", message }]);
}

function credential(revealed: Revealed): GitCredential {
  return revealed.kind === "value" ? { kind: "token", token: revealed.value } : { kind: "unavailable" };
}

function location(row: SecretRow, version: number, actorId: string): SecretLocation {
  return { customerId: row.customerId, customerSlug: row.customer.slug, secretRefId: row.id, name: row.name, version, secretKeyPath: row.secretKeyPath, actorId };
}

/** 403 for a secret whose stored path is outside its tenant prefix (already audited by the store). */
function prefixForbidden(): ForbiddenException {
  return new ForbiddenException({ reason: "prefix_violation" });
}

@Injectable()
export class VaultService {
  constructor(
    private readonly secrets: VaultRepository,
    @Inject(SECRET_STORE_PORT) private readonly store: SecretStorePort,
    private readonly ids: SystemIdGenerator,
    private readonly clock: SystemClock,
    private readonly bindings: SecretBindingRegistry = new SecretBindingRegistry(),
  ) {}

  async list(tenant: TenantContext, query: SecretListQuery): Promise<Page<SecretView>> {
    const filters: unknown[] = [scopeWhere(tenant, "secretos:ver", "SecretReference")];
    if (query.customerId !== undefined) {
      ensureCustomer(tenant, "secretos:ver", query.customerId);
      filters.push({ customerId: query.customerId });
    }
    filters.push(query.status === undefined ? { status: "active" } : { status: query.status }, { customer: { deletedAt: null } });
    const { rows, total } = await this.secrets.page({ where: { AND: filters }, ...pageWindow(query) });
    return toPage(rows.map(toSecretView), total, query);
  }

  async create(tenant: TenantContext, input: SecretCreate): Promise<SecretView> {
    ensureCustomer(tenant, "secretos:crear", input.customerId);
    const id = this.ids.uuid();
    const secret = {
      id,
      customerId: input.customerId,
      name: input.name,
      providerType: input.providerType,
      secretKeyPath: `${PENDING_PATH}${id}`,
      allowedHost: input.allowedHost ?? defaultAllowedHost(input.providerType),
    };
    const persist = (draft: SecretRow): Promise<StoredSecret> => this.persistNew(draft, input.value, tenant.actorId);
    const row = await this.secrets.create(secret, persist).catch((error: unknown) => rethrowConflict(error, "name_taken"));
    return toSecretView(row);
  }

  async rotate(tenant: TenantContext, id: string, value: string): Promise<RotatedSecretView> {
    const current = await this.loadActive(tenant, "secretos:rotar", id);
    const nextVersion = current.version + 1;
    const persist = (): Promise<SealedSecret | null> =>
      this.store.write(location(current, nextVersion, tenant.actorId), value).catch((error: unknown) => {
        throw error instanceof PrefixViolationError ? prefixForbidden() : error;
      });
    const outcome = await this.secrets
      .rotate({ id, nextVersion, rotatedAt: new Date(this.clock.now()) }, persist, (secretRefId) =>
        this.bindings.findRotationBlockReason(secretRefId),
      )
      .catch((error: unknown) => rethrowConflict(error, "concurrent_rotation"));
    if (outcome.kind === "blocked") {
      throw new ConflictProblem({
        reason: outcome.reason,
        path: "secretRefId",
        message: outcome.reason === "bound_to_provisioning_job" ? VAULT_MESSAGES.revokeBlockedByProvisioning.i18nKey : VAULT_MESSAGES.revokeBlocked.i18nKey,
        customerId: current.customerId,
      });
    }
    return { ...toSecretView(outcome.row), previousVersion: current.version };
  }

  async test(tenant: TenantContext, id: string): Promise<SecretTestResult & { readonly id: string; readonly customerId: string; readonly providerType: string }> {
    const current = await this.loadActive(tenant, "secretos:probar", id);
    const started = this.clock.now();
    const revealed = await this.reveal(current, tenant.actorId);
    if (revealed.kind === "forbidden") throw prefixForbidden();
    return { id, customerId: current.customerId, providerType: current.providerType, isOk: revealed.kind === "value", latencyMs: this.clock.now() - started };
  }

  async revoke(tenant: TenantContext, id: string): Promise<SecretView> {
    const current = await this.loadActive(tenant, "secretos:revocar", id);
    const outcome = await this.secrets.revokeUnbound(
      id,
      { deletedAt: new Date(this.clock.now()), deletedBy: tenant.actorId },
      (secretRefId) => this.bindings.findBindingReason(secretRefId),
    );
    if (outcome.kind === "bound") {
      const BY_REASON: Readonly<Record<string, string>> = {
        bound_to_customer_mcp_config: VAULT_MESSAGES.revokeBlockedByCustomerMcp.i18nKey,
        bound_to_provisioning_job: VAULT_MESSAGES.revokeBlockedByProvisioning.i18nKey,
      };
      const message = BY_REASON[outcome.reason] ?? VAULT_MESSAGES.revokeBlocked.i18nKey;
      throw new ConflictProblem({
        reason: outcome.reason,
        path: "secretRefId",
        message,
        customerId: current.customerId,
      });
    }
    return toSecretView(outcome.row);
  }

  /** Repositories may only bind an active secret of the same customer whose allowed host is the git URL's host. */
  async assertBindable(secretRefId: string, customerId: string, gitUrl: string): Promise<void> {
    const row = await this.secrets.findForBinding(secretRefId);
    if (!usableFor(row, customerId, gitUrl)) throw unusableSecret();
  }

  /** Customer MCP defaults may only bind an active `github_pat` secret of the same customer allowed for `github.com`. */
  async assertCustomerMcpSecret(secretRefId: string, customerId: string): Promise<void> {
    const row = await this.secrets.findForBinding(secretRefId);
    const request: BoundSecretRequest = {
      secretRefId,
      customerId,
      providerType: "github_pat",
      url: "https://github.com",
    };
    if (!boundUsable(row, request)) {
      throw unusableSecret("mcpSecretRefId", CLIENT_MESSAGES.incompatibleSecret.i18nKey);
    }
  }

  /** Checks whether a customer's MCP credential is still active under a `FOR SHARE` lock (used on customer restore). */
  async isSecretActiveForBinding(secretRefId: string, customerId: string): Promise<boolean> {
    const row = await this.secrets.findForBinding(secretRefId);
    return row !== null && row.status === "active" && row.deletedAt === null && row.customerId === customerId;
  }

  /** Integrations may only bind a live secret of the same customer and provider (and host, for outbound use). */
  async assertBoundUsable(request: BoundSecretRequest, field: string): Promise<void> {
    const row = await this.secrets.findForBinding(request.secretRefId);
    if (!boundUsable(row, request)) throw unusableSecret(field, "integrations.validation.secretMismatch");
  }

  /**
   * Plaintext for the scanner's in-memory clone credentials, only for the secret's allowed host.
   * Never logged or returned over HTTP. `host_mismatch` means the token must not leave the box.
   */
  async revealForGit(secretRefId: string, customerId: string, gitUrl: string): Promise<GitCredential> {
    const row = await this.secrets.findById(secretRefId);
    if (!isLive(row, customerId)) return { kind: "unavailable" };
    if (!hostAllowed(gitUrl, row.allowedHost)) return { kind: "host_mismatch" };
    return credential(await this.reveal(row, SYSTEM_ACTOR));
  }

  /**
   * Plaintext of the customer's newest active secret of `providerType`, only when its allowed host is
   * the host of `url` (for example `litellm_api_key` for the LiteLLM base URL). Never logged or returned.
   */
  async revealProviderSecret(customerId: string, providerType: ProviderType, url: string): Promise<GitCredential> {
    const row = await this.secrets.findActiveByProvider(customerId, providerType);
    if (!isLive(row, customerId)) return { kind: "unavailable" };
    if (!hostAllowed(url, row.allowedHost)) return { kind: "host_mismatch" };
    return credential(await this.reveal(row, SYSTEM_ACTOR));
  }

  /** Plaintext of one integration secret (null when unusable). Never logged or returned over HTTP. */
  async revealBound(request: BoundSecretRequest): Promise<string | null> {
    const row = await this.secrets.findById(request.secretRefId);
    if (!boundUsable(row, request)) return null;
    const revealed = await this.reveal(row, SYSTEM_ACTOR);
    return revealed.kind === "value" ? revealed.value : null;
  }

  /** Readiness of the configured store (AWS reachability; the local store is always up). */
  ping(): Promise<boolean> {
    return this.store.ping();
  }

  /** The customer must still be live before anything reaches the store (AWS writes are external). */
  private async persistNew(draft: SecretRow, value: string, actorId: string): Promise<StoredSecret> {
    if (draft.customer.deletedAt !== null) throw new NotFoundException({ reason: "customer_not_found" });
    const secretKeyPath = this.store.locate({ customerId: draft.customerId, customerSlug: draft.customer.slug, secretRefId: draft.id, name: draft.name });
    const sealed = await this.store.write(location({ ...draft, secretKeyPath }, 1, actorId), value).catch((error: unknown) => {
      throw error instanceof PrefixViolationError ? prefixForbidden() : error;
    });
    return { secretKeyPath, sealed };
  }

  private async reveal(row: SecretRow, actorId: string): Promise<Revealed> {
    const sealed = await this.secrets.latestVersion(row.id, row.version);
    try {
      return { kind: "value", value: await this.store.read(location(row, row.version, actorId), sealed) };
    } catch (error) {
      if (error instanceof PrefixViolationError) return { kind: "forbidden" };
      Logger.warn({ event: "vault.decrypt_failed", secretRefId: row.id, error: error instanceof Error ? error.name : "unknown" }, "VaultService");
      return { kind: "unavailable" };
    }
  }

  private async loadActive(tenant: TenantContext, permission: string, id: string): Promise<SecretRow> {
    const row = await this.secrets.findById(id);
    if (row === null) throw new NotFoundException({ reason: "not_found" });
    ensureRecord(tenant, permission, row.customerId);
    if (row.status !== "active" || row.customer.deletedAt !== null) throw new NotFoundException({ reason: "not_found" });
    return row;
  }
}
