import { Inject, Injectable, Logger } from "@nestjs/common";
import type { DiscoveredEndpoint, ScanDiagnostics, ScanDiagnosticCode, ScanSnapshotView, ScanStatus } from "@agentlab/contracts/scanner";
import { normalizedGitUrl, type RepositoryView } from "@agentlab/contracts/clients";
import { AuditService } from "../audit/index.js";
import type { TenantContext } from "../authz/index.js";
import { RepositoriesService } from "../clients/index.js";
import { McpCatalogService } from "../mcp-catalog/index.js";
import { SystemIdGenerator } from "../platform/index.js";
import { UnitOfWork } from "../prisma/index.js";
import { VaultService } from "../vault/index.js";
import { EndpointAnalyzer } from "./endpoint-analyzers.service.js";
import { RepoIndexer } from "./repo-index.service.js";
import { RepoScannerRepository, type SnapshotRow } from "./repo-scanner.repository.js";
import { GIT_CHECKOUT_PORT, GitCheckoutError, type Checkout, type GitCheckoutPort } from "./repo-scanner.token.js";
import { ScanSlots } from "./scan-slots.service.js";
import { ToolContractAnalyzer } from "./tool-contract.service.js";

type DiscoveredTools = Parameters<McpCatalogService["upsertDiscovered"]>[1];

/** Persisting a scan is a handful of inserts; the clone already happened outside. */
const PERSIST_TRANSACTION = { maxWait: 5000, timeout: 15_000 } as const;

const EMPTY_DIAGNOSTICS = { skippedSymlinks: 0, skippedBinaries: 0, skippedForbidden: 0, skippedLarge: 0 } as const;

interface ScanOutcome {
  readonly commitSha: string | null;
  readonly fileCount: number;
  readonly endpoints: readonly DiscoveredEndpoint[];
  readonly toolsCount: number;
  readonly diagnostics: ScanDiagnostics;
  readonly tools: DiscoveredTools;
}

function failed(code: ScanDiagnosticCode, commitSha: string | null = null): ScanOutcome {
  return { commitSha, fileCount: 0, endpoints: [], toolsCount: 0, diagnostics: { code, ...EMPTY_DIAGNOSTICS }, tools: [] };
}

function toSnapshotView(row: SnapshotRow): ScanSnapshotView {
  return {
    id: row.id,
    customerId: row.customerId,
    repositoryId: row.repositoryId,
    commitSha: row.commitSha,
    branch: row.branch,
    scannedFileCount: row.scannedFileCount,
    discoveredEndpoints: row.discoveredEndpointsJson as DiscoveredEndpoint[],
    discoveredToolsCount: row.discoveredToolsCount,
    status: row.status as ScanStatus,
    diagnostics: row.diagnosticsJson as ScanDiagnostics,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class RepoScannerService {
  constructor(
    private readonly snapshots: RepoScannerRepository,
    private readonly repositories: RepositoriesService,
    private readonly vault: VaultService,
    private readonly catalog: McpCatalogService,
    private readonly audit: AuditService,
    @Inject(GIT_CHECKOUT_PORT) private readonly git: GitCheckoutPort,
    private readonly indexer: RepoIndexer,
    private readonly endpoints: EndpointAnalyzer,
    private readonly tools: ToolContractAnalyzer,
    private readonly ids: SystemIdGenerator,
    private readonly unitOfWork: UnitOfWork,
    private readonly slots: ScanSlots,
  ) {}

  /**
   * The clone and the analysis hold no database connection; the snapshot, tool upserts and
   * their audit rows commit in one short transaction afterwards.
   */
  async scan(tenant: TenantContext, repositoryId: string, ref: string | undefined): Promise<ScanSnapshotView> {
    const repository = await this.repositories.requireActive(tenant, "repositorios:escanear", repositoryId);
    const branch = ref ?? repository.productionBranch;
    const outcome = await this.slots.run(() => this.run(repository, branch));
    const status: ScanStatus = outcome.diagnostics.code === null ? "succeeded" : "failed";
    const row = await this.unitOfWork.run(async () => {
      await this.registerTools(tenant, repository, outcome.tools);
      const created = await this.snapshots.create({
        id: this.ids.uuid(),
        customerId: repository.customerId,
        repositoryId,
        branch,
        status,
        commitSha: outcome.commitSha,
        scannedFileCount: outcome.fileCount,
        discoveredEndpoints: outcome.endpoints.map((endpoint) => ({ ...endpoint })),
        discoveredToolsCount: outcome.toolsCount,
        diagnostics: { ...outcome.diagnostics },
      });
      if (status === "succeeded" && outcome.commitSha !== null) {
        await this.repositories.markScanned(repositoryId, { commitSha: outcome.commitSha, fileCount: outcome.fileCount });
      }
      return created;
    }, PERSIST_TRANSACTION);
    return toSnapshotView(row);
  }

  async list(tenant: TenantContext, repositoryId: string): Promise<ScanSnapshotView[]> {
    await this.repositories.requireActive(tenant, "repositorios:ver", repositoryId);
    return (await this.snapshots.listForRepository(repositoryId)).map(toSnapshotView);
  }

  private async run(repository: RepositoryView, branch: string): Promise<ScanOutcome> {
    const url = normalizedGitUrl(repository.gitUrl);
    if (url === null) return failed("git_host_not_allowed");
    const token = await this.credential(repository);
    if (typeof token === "object" && token !== null) return failed(token.code);
    let checkout: Checkout;
    try {
      checkout = await this.git.checkout({ url, ref: branch, token });
    } catch (error) {
      // Only the safe diagnostic code is recorded: git stderr, tokens and paths never reach the snapshot or the logs.
      const code = error instanceof GitCheckoutError ? error.code : "clone_failed";
      Logger.warn({ event: "repo_scanner.checkout_failed", code }, RepoScannerService.name);
      return failed(code);
    }
    try {
      const index = await this.indexer.index(checkout.dir, repository);
      if (index.diagnostics.code !== null) return { ...failed(index.diagnostics.code, checkout.commitSha), diagnostics: index.diagnostics };
      const found = repository.repoRole === "mcp_server" ? this.tools.discover(index.files) : [];
      return {
        commitSha: checkout.commitSha,
        fileCount: index.files.length,
        endpoints: this.endpoints.discover(index.files),
        toolsCount: found.length,
        diagnostics: index.diagnostics,
        tools: found,
      };
    } finally {
      await checkout.dispose();
    }
  }

  /**
   * `null` = public repository; a string = token for the secret's allowed host; otherwise the
   * diagnostic to fail with. A host mismatch never reaches the checkout, so the token stays put.
   */
  private async credential(repository: RepositoryView): Promise<string | null | { readonly code: ScanDiagnosticCode }> {
    if (repository.secretRefId === null) return null;
    const credential = await this.vault.revealForGit(repository.secretRefId, repository.customerId, repository.gitUrl);
    if (credential.kind === "token") return credential.token;
    return { code: credential.kind === "host_mismatch" ? "secret_host_mismatch" : "secret_unavailable" };
  }

  private async registerTools(tenant: TenantContext, repository: RepositoryView, found: DiscoveredTools): Promise<void> {
    if (found.length === 0) return;
    const created = await this.catalog.upsertDiscovered(repository, found);
    for (const tool of created) {
      await this.audit.record({
        eventKey: "mcp.tool_registered",
        result: "success",
        actorId: tenant.actorId,
        subjectId: tool.id,
        customerId: tool.customerId,
        entityType: "McpToolRecord",
        correlationId: tenant.correlationId,
        metadata: { toolName: tool.toolName, category: tool.category, source: "scanner", compliant: String(tool.contractCompliance.isCompliant) },
      });
    }
  }
}
