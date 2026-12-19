import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { KNOWLEDGE_COMPLIANCE_CHECKS, KNOWLEDGE_MESSAGES } from "@agentlab/contracts/knowledge-mcp";
import type { KnowledgeComplianceResult, KnowledgeServerListQuery, KnowledgeServerRegister, KnowledgeServerStatus, KnowledgeServerView, KnowledgeSyncStatus } from "@agentlab/contracts/knowledge-mcp";
import type { Page } from "@agentlab/contracts/pagination";
import { z } from "zod";
import { isoOrNull, pageWindow, rethrowConflict, toPage } from "../../http/page.js";
import { ValidationProblem } from "../../http/problem.js";
import { ensureCustomer, ensureRecord, scopeWhere, type TenantContext } from "../authz/index.js";
import { SystemClock, SystemIdGenerator } from "../platform/index.js";
import { VaultService } from "../vault/index.js";
import { KnowledgeMcpRepository, type KnowledgeServerRow, type ProbeSnapshot } from "./knowledge-mcp.repository.js";
import { KNOWLEDGE_PROBE, type KnowledgeProbe, type KnowledgeProbeOutcome } from "./knowledge-probe.token.js";

const VIEW = "servidores_mcp:ver";
const REGISTER = "servidores_mcp:registrar";
const SYNC = "servidores_mcp:sincronizar";
const SUBJECT = "KnowledgeMcpServer";
const PROVIDER = "client_service_token";
const storedChecks = z.array(z.object({ check: z.enum(KNOWLEDGE_COMPLIANCE_CHECKS), isPassing: z.boolean() }));

function toView(row: KnowledgeServerRow): KnowledgeServerView {
  return {
    id: row.id,
    customerId: row.customerId,
    clientId: row.clientId,
    baseUrl: row.baseUrl,
    bearerSecretRefId: row.bearerSecretRefId,
    status: row.status as KnowledgeServerStatus,
    lastSyncStatus: row.lastSyncStatus as KnowledgeSyncStatus,
    lastErrorCode: row.lastErrorCode,
    corpusVersionHash: row.corpusVersionHash,
    documentCount: row.documentCount,
    quarantinedCount: row.quarantinedCount,
    toolNames: row.toolNames,
    checks: storedChecks.safeParse(row.checks).data ?? [],
    lastSyncedAt: isoOrNull(row.lastSyncedAt),
    createdAt: row.createdAt.toISOString(),
  };
}

function problem(path: string, message: string): ValidationProblem {
  return new ValidationProblem([{ path, code: "custom", message }]);
}

function corpusOf(outcome: KnowledgeProbeOutcome): Pick<ProbeSnapshot, "corpusVersionHash" | "documentCount" | "quarantinedCount"> {
  const corpus = outcome.corpus;
  if (corpus === null) return { corpusVersionHash: null, documentCount: 0, quarantinedCount: 0 };
  return { corpusVersionHash: corpus.corpusVersionHash, documentCount: corpus.documentCount, quarantinedCount: corpus.quarantinedCount };
}

/** Compliant only when every Slide 10 check passed and no transport error happened. */
function snapshotOf(outcome: KnowledgeProbeOutcome, now: Date): ProbeSnapshot {
  const isCompliant = outcome.errorCode === null && outcome.checks.every((result) => result.isPassing);
  return {
    status: isCompliant ? "compliant" : "non_compliant",
    lastSyncStatus: isCompliant ? "ok" : "failed",
    lastErrorCode: isCompliant ? null : outcome.errorCode ?? "contract_failed",
    ...corpusOf(outcome),
    toolNames: [...outcome.toolNames],
    checks: outcome.checks.map((result: KnowledgeComplianceResult) => ({ ...result })),
    lastSyncedAt: now,
  };
}

/** A failed sync before any request (host no longer allowed, secret gone): every check false, corpus kept. */
function blockedSnapshot(current: KnowledgeServerRow, errorCode: string, now: Date): ProbeSnapshot {
  return {
    status: "non_compliant",
    lastSyncStatus: "failed",
    lastErrorCode: errorCode,
    corpusVersionHash: current.corpusVersionHash,
    documentCount: current.documentCount,
    quarantinedCount: current.quarantinedCount,
    toolNames: current.toolNames,
    checks: KNOWLEDGE_COMPLIANCE_CHECKS.map((check) => ({ check, isPassing: false })),
    lastSyncedAt: now,
  };
}

/** Registry of per-client knowledge MCP servers: SSRF allowlist, vault-held bearer, Slide 10 probe. */
@Injectable()
export class KnowledgeMcpService {
  constructor(
    private readonly repository: KnowledgeMcpRepository,
    private readonly vault: VaultService,
    private readonly ids: SystemIdGenerator,
    private readonly clock: SystemClock,
    private readonly config: ConfigService,
    @Inject(KNOWLEDGE_PROBE) private readonly probe: KnowledgeProbe,
  ) {}

  async list(tenant: TenantContext, query: KnowledgeServerListQuery): Promise<Page<KnowledgeServerView>> {
    const where: unknown[] = [scopeWhere(tenant, VIEW, SUBJECT)];
    if (query.customerId !== undefined) {
      ensureCustomer(tenant, VIEW, query.customerId);
      where.push({ customerId: query.customerId });
    }
    const { rows, total } = await this.repository.list({ where: { AND: where }, ...pageWindow(query) });
    return toPage(rows.map(toView), total, query);
  }

  /** Allowed host, live customer secret, then the probe: only a fully compliant server is stored (422 otherwise). */
  async register(tenant: TenantContext, input: KnowledgeServerRegister): Promise<KnowledgeServerView> {
    ensureCustomer(tenant, REGISTER, input.customerId);
    if (!this.isHostAllowed(input.baseUrl)) throw problem("baseUrl", KNOWLEDGE_MESSAGES.hostNotAllowed.i18nKey);
    const binding = { secretRefId: input.bearerSecretRefId, customerId: input.customerId, providerType: PROVIDER } as const;
    await this.vault.assertBoundUsable(binding, "bearerSecretRefId");
    const token = await this.vault.revealBound(binding);
    if (token === null) throw problem("bearerSecretRefId", KNOWLEDGE_MESSAGES.secretMismatch.i18nKey);
    const snapshot = snapshotOf(await this.probe.probe({ baseUrl: input.baseUrl, clientId: input.clientId, token }), new Date(this.clock.now()));
    if (snapshot.status !== "compliant") throw problem("baseUrl", KNOWLEDGE_MESSAGES.probeFailed.i18nKey);
    const row = await this.repository
      .create({ ...input, ...snapshot, id: this.ids.uuid(), createdById: tenant.actorId })
      .catch((error: unknown) => rethrowConflict(error, "server_exists"));
    return toView(row);
  }

  /** Re-probes and stores the outcome either way; `lastSyncStatus: failed` marks the audit row as a failure. */
  async sync(tenant: TenantContext, id: string): Promise<KnowledgeServerView> {
    const current = await this.repository.find(id);
    if (current === null) throw new NotFoundException({ reason: "not_found" });
    ensureRecord(tenant, SYNC, current.customerId);
    const now = new Date(this.clock.now());
    if (!this.isHostAllowed(current.baseUrl)) return toView(await this.repository.update(id, blockedSnapshot(current, "host_not_allowed", now)));
    const token = await this.vault.revealBound({ secretRefId: current.bearerSecretRefId, customerId: current.customerId, providerType: PROVIDER });
    if (token === null) return toView(await this.repository.update(id, blockedSnapshot(current, "secret_unavailable", now)));
    const outcome = await this.probe.probe({ baseUrl: current.baseUrl, clientId: current.clientId, token });
    return toView(await this.repository.update(id, snapshotOf(outcome, now)));
  }

  /** Deny by default: each entry must match the exact `origin` or `host:port` (bare hostnames without port are rejected). */
  private isHostAllowed(baseUrl: string): boolean {
    const allowed = (this.config.get<string>("KNOWLEDGE_MCP_ALLOWED_HOSTS") ?? "")
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry !== "");
    const url = new URL(baseUrl);
    const fallbackPort = url.protocol === "https:" ? "443" : "80";
    const effectivePort = url.port !== "" ? url.port : fallbackPort;
    const hostPort = `${url.hostname.toLowerCase()}:${effectivePort}`;
    const originWithPort = `${url.protocol}//${hostPort}`;
    return allowed.some((entry) => {
      if (entry.startsWith("http://") || entry.startsWith("https://")) {
        return entry === url.origin.toLowerCase() || entry === originWithPort;
      }
      return entry.includes(":") && entry === hostPort;
    });
  }
}
