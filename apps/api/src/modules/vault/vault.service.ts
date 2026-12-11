import { ConflictException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import type { Page } from "@agentlab/contracts/pagination";
import { defaultAllowedHost, hostAllowed } from "@agentlab/contracts/vault";
import type {
  ProviderType,
  SecretCreate,
  SecretListQuery,
  SecretStatus,
  SecretTestResult,
  SecretView,
} from "@agentlab/contracts/vault";
import { isoOrNull, pageWindow, rethrowConflict, toPage } from "../../http/page.js";
import { ValidationProblem } from "../../http/problem.js";
import { ensureCustomer, ensureRecord, scopeWhere, type TenantContext } from "../authz/index.js";
import { SystemClock, SystemIdGenerator } from "../platform/index.js";
import { VaultRepository, type SecretRow } from "./vault.repository.js";
import { SECRET_VAULT_PORT, secretAad, type SecretVaultPort } from "./vault.token.js";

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

function isLive(row: SecretRow | null, customerId: string): row is SecretRow {
  return row !== null && row.status === "active" && row.customerId === customerId && row.customer.deletedAt === null;
}

function usableFor(row: SecretRow | null, customerId: string, gitUrl: string): boolean {
  return isLive(row, customerId) && hostAllowed(gitUrl, row.allowedHost);
}

function unusableSecret(): ValidationProblem {
  return new ValidationProblem([{ path: "secretRefId", code: "custom", message: "repos.validation.secretMismatch" }]);
}

@Injectable()
export class VaultService {
  constructor(
    private readonly secrets: VaultRepository,
    @Inject(SECRET_VAULT_PORT) private readonly vault: SecretVaultPort,
    private readonly ids: SystemIdGenerator,
    private readonly clock: SystemClock,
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
      secretKeyPath: `local://${input.customerId}/${input.name}`,
      allowedHost: input.allowedHost ?? defaultAllowedHost(input.providerType),
    };
    const seal = (secretRefId: string) => this.vault.seal(input.value, secretAad(input.customerId, secretRefId, 1));
    const row = await this.secrets.create(secret, seal).catch((error: unknown) => rethrowConflict(error, "name_taken"));
    // Throwing here rolls back the request transaction, so no secret is left for a deleted customer.
    if (row.customer.deletedAt !== null) throw new NotFoundException({ reason: "customer_not_found" });
    return toSecretView(row);
  }

  async rotate(tenant: TenantContext, id: string, value: string): Promise<RotatedSecretView> {
    const current = await this.loadActive(tenant, "secretos:rotar", id);
    const nextVersion = current.version + 1;
    const sealed = this.vault.seal(value, secretAad(current.customerId, id, nextVersion));
    const row = await this.secrets
      .rotate({ id, nextVersion, rotatedAt: new Date(this.clock.now()), sealed })
      .catch((error: unknown) => rethrowConflict(error, "concurrent_rotation"));
    return { ...toSecretView(row), previousVersion: current.version };
  }

  async test(tenant: TenantContext, id: string): Promise<SecretTestResult & { readonly id: string; readonly customerId: string; readonly providerType: string }> {
    const current = await this.loadActive(tenant, "secretos:probar", id);
    const started = this.clock.now();
    const isOk = (await this.reveal(current)) !== null;
    return { id, customerId: current.customerId, providerType: current.providerType, isOk, latencyMs: this.clock.now() - started };
  }

  async revoke(tenant: TenantContext, id: string): Promise<SecretView> {
    await this.loadActive(tenant, "secretos:revocar", id);
    const row = await this.secrets.revokeUnbound(id, { deletedAt: new Date(this.clock.now()), deletedBy: tenant.actorId });
    if (row === null) throw new ConflictException({ reason: "secret_bound" });
    return toSecretView(row);
  }

  /** Repositories may only bind an active secret of the same customer whose allowed host is the git URL's host. */
  async assertBindable(secretRefId: string, customerId: string, gitUrl: string): Promise<void> {
    const row = await this.secrets.findForBinding(secretRefId);
    if (!usableFor(row, customerId, gitUrl)) throw unusableSecret();
  }

  /**
   * Plaintext for the scanner's in-memory clone credentials, only for the secret's allowed host.
   * Never logged or returned over HTTP. `host_mismatch` means the token must not leave the box.
   */
  async revealForGit(secretRefId: string, customerId: string, gitUrl: string): Promise<GitCredential> {
    const row = await this.secrets.findById(secretRefId);
    if (!isLive(row, customerId)) return { kind: "unavailable" };
    if (!hostAllowed(gitUrl, row.allowedHost)) return { kind: "host_mismatch" };
    const token = await this.reveal(row);
    return token === null ? { kind: "unavailable" } : { kind: "token", token };
  }

  /**
   * Plaintext of the customer's newest active secret of `providerType`, only when its allowed host is
   * the host of `url` (for example `litellm_api_key` for the LiteLLM base URL). Never logged or returned.
   */
  async revealProviderSecret(customerId: string, providerType: ProviderType, url: string): Promise<GitCredential> {
    const row = await this.secrets.findActiveByProvider(customerId, providerType);
    if (!isLive(row, customerId)) return { kind: "unavailable" };
    if (!hostAllowed(url, row.allowedHost)) return { kind: "host_mismatch" };
    const token = await this.reveal(row);
    return token === null ? { kind: "unavailable" } : { kind: "token", token };
  }

  private async reveal(row: SecretRow): Promise<string | null> {
    const sealed = await this.secrets.latestVersion(row.id, row.version);
    if (sealed === null) return null;
    try {
      return this.vault.open(sealed, secretAad(row.customerId, row.id, row.version));
    } catch (error) {
      Logger.warn({ event: "vault.decrypt_failed", secretRefId: row.id, error: error instanceof Error ? error.name : "unknown" }, "VaultService");
      return null;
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
