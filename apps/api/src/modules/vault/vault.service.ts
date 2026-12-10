import { ConflictException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import type { Page } from "@agentlab/contracts/pagination";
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
    version: row.version,
    status: row.status as SecretStatus,
    lastRotatedAt: isoOrNull(row.lastRotatedAt),
    createdAt: row.createdAt.toISOString(),
  };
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
    filters.push(query.status === undefined ? { status: "active" } : { status: query.status });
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
    };
    const seal = (secretRefId: string) => this.vault.seal(input.value, secretAad(input.customerId, secretRefId, 1));
    const row = await this.secrets.create(secret, seal).catch((error: unknown) => rethrowConflict(error, "name_taken"));
    return toSecretView(row);
  }

  async rotate(tenant: TenantContext, id: string, value: string): Promise<RotatedSecretView> {
    const current = await this.loadActive(tenant, "secretos:rotar", id);
    const nextVersion = current.version + 1;
    const sealed = this.vault.seal(value, secretAad(current.customerId, id, nextVersion));
    const row = await this.secrets.rotate({ id, nextVersion, rotatedAt: new Date(this.clock.now()), sealed });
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
    if ((await this.secrets.boundRepositoryCount(id)) > 0) throw new ConflictException({ reason: "secret_bound" });
    const row = await this.secrets.revoke(id, { deletedAt: new Date(this.clock.now()), deletedBy: tenant.actorId });
    return toSecretView(row);
  }

  /** Repositories may only bind an active secret of the same customer. */
  async assertBindable(secretRefId: string, customerId: string): Promise<void> {
    const row = await this.secrets.findById(secretRefId);
    if (row === null || row.status !== "active" || row.customerId !== customerId) throw unusableSecret();
  }

  /** Plaintext for the scanner's in-memory clone credentials. Never logged or returned over HTTP. */
  async revealForCustomer(secretRefId: string, customerId: string): Promise<string | null> {
    const row = await this.secrets.findById(secretRefId);
    if (row === null || row.status !== "active" || row.customerId !== customerId) return null;
    return this.reveal(row);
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
    if (row.status !== "active") throw new NotFoundException({ reason: "not_found" });
    return row;
  }
}
