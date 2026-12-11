/** 015 unit-test doubles shared by the mcp-factory and pr-governance specs (in-memory proposals, runner kit). */
import type { RepositoryView } from "@agentlab/contracts/clients";
import { DEFAULT_FACTORY_CONCURRENCY, DEFAULT_FACTORY_MAX_QUEUED, FactorySlots, GenerationRunner, ProposalGates } from "../../src/modules/mcp-factory/index.js";
import type { ArtifactRow, ProposalRow, ProposalUpdate, ProposalWrite } from "../../src/modules/mcp-factory/mcp-factory.repository.js";
import { FixtureWorkspaces, ScriptedLlm, type GovernedRemote } from "./factory-fixtures.e2e.js";

export const FACTORY_IDS = {
  A: "11111111-1111-4111-8111-111111111111",
  B: "22222222-2222-4222-8222-222222222222",
  P: "33333333-3333-4333-8333-333333333333",
  R: "66666666-6666-4666-8666-666666666666",
  ID: "44444444-4444-4444-8444-444444444444",
  TOOL: "moodle_usuarios_listar",
  URL_MCP: "https://git.fixture.test/acme/mcp.git",
} as const;
const { A, P, R, ID, TOOL, URL_MCP } = FACTORY_IDS;
const NOW = new Date("2026-12-11T12:00:00Z");
/** Runner clock: one hour after the seeded rows, so they are stale for the boot sweep. */
export const CLOCK_NOW = NOW.getTime() + 3_600_000;

export class MemoryProposals {
  readonly rows = new Map<string, ProposalRow>();
  readonly artifactRows: (ArtifactRow & { id: string; proposalId: string })[] = [];
  hasConflict = false;

  seed(overrides: Partial<ProposalRow> = {}): ProposalRow {
    const row: ProposalRow = {
      id: ID,
      customerId: A,
      productId: P,
      repositoryId: R,
      mode: "mcp_custom_tool",
      prompt: "Lista usuarios [[scenario:good]]",
      toolName: TOOL,
      riskTier: "read_only",
      status: "queued",
      baseBranch: "master",
      targetBranch: "testing",
      baseCommitSha: null,
      featureBranch: null,
      diffText: null,
      contractReportJson: null,
      errorCode: null,
      prNumber: null,
      prUrl: null,
      correlationId: "req-1",
      requestedById: "u-requester",
      approvedById: null,
      createdAt: NOW,
      ...overrides,
    };
    this.rows.set(row.id, row);
    return row;
  }

  private apply(id: string, change: ProposalUpdate): ProposalRow {
    const current = this.rows.get(id);
    if (current === undefined) throw new Error("missing");
    const { contractReport, validationReport, ...columns } = change;
    const next = { ...current, ...columns, ...(contractReport === undefined ? {} : { contractReportJson: contractReport }) };
    if (validationReport !== undefined) Object.assign(next, { validationReport });
    this.rows.set(id, next);
    return next;
  }

  page(): Promise<{ rows: ProposalRow[]; total: number }> {
    return Promise.resolve({ rows: [...this.rows.values()], total: this.rows.size });
  }
  findLive(id: string): Promise<ProposalRow | null> {
    return Promise.resolve(this.rows.get(id) ?? null);
  }
  artifacts(proposalId: string): Promise<ArtifactRow[]> {
    return Promise.resolve(this.artifactRows.filter((row) => row.proposalId === proposalId));
  }
  create(write: ProposalWrite): Promise<ProposalRow> {
    if (this.hasConflict) return Promise.reject(Object.assign(new Error("unique"), { code: "P2002" }));
    return Promise.resolve(this.seed({ ...write, status: "queued" }));
  }
  transition(id: string, from: readonly string[], change: ProposalUpdate): Promise<boolean> {
    const row = this.rows.get(id);
    if (row === undefined || !from.includes(row.status)) return Promise.resolve(false);
    this.apply(id, change);
    return Promise.resolve(true);
  }
  update(id: string, change: ProposalUpdate): Promise<ProposalRow> {
    return Promise.resolve(this.apply(id, change));
  }
  addArtifacts(proposalId: string, rows: readonly (ArtifactRow & { id: string })[]): Promise<void> {
    this.artifactRows.push(...rows.map((row) => ({ ...row, proposalId })));
    return Promise.resolve();
  }
  /** The memory rows have no updatedAt: createdAt stands in for it. */
  findInFlight(staleBefore: Date): Promise<ProposalRow[]> {
    return Promise.resolve([...this.rows.values()].filter((row) => ["queued", "generating", "publishing"].includes(row.status) && row.createdAt < staleBefore));
  }
}

export function repositoryView(overrides: Partial<RepositoryView> = {}): RepositoryView {
  return {
    id: R,
    customerId: A,
    productId: P,
    repoRole: "mcp_server",
    gitUrl: URL_MCP,
    productionBranch: "master",
    integrationBranch: "testing",
    allowedPaths: ["src/"],
    forbiddenPaths: ["Config/", "sql/"],
    secretRefId: null,
    lastScannedCommitSha: null,
    lastScannedFileCount: null,
    createdAt: NOW.toISOString(),
    deletedAt: null,
    ...overrides,
  };
}

export interface RunnerKit {
  readonly runner: GenerationRunner;
  readonly proposals: MemoryProposals;
  readonly audits: { eventKey: string; result: string; actorId: string; metadata?: Readonly<Record<string, string>> }[];
  readonly llm: ScriptedLlm;
  readonly workspaces: FixtureWorkspaces;
  readonly audit: { record(entry: RunnerKit["audits"][number]): Promise<void> };
}

export function runnerKit(options: {
  remote?: GovernedRemote;
  repository?: RepositoryView | null;
  scenarios?: ConstructorParameters<typeof ScriptedLlm>[0];
  config?: Record<string, string>;
  llmKey?: "token" | "unavailable";
  gitKey?: "token" | "unavailable";
  shouldProductFail?: boolean;
}): RunnerKit {
  const proposals = new MemoryProposals();
  const audits: RunnerKit["audits"] = [];
  const llm = new ScriptedLlm(options.scenarios ?? {});
  const workspaces = new FixtureWorkspaces(options.remote === undefined ? {} : { [URL_MCP]: options.remote });
  const repository = options.repository === undefined ? repositoryView() : options.repository;
  const config = { AGENTLAB_LLM_BASE_URL: "https://llm.agentlab.test", AGENTLAB_LLM_MODEL: "mas-default", ...options.config };
  const credential = (kind: "token" | "unavailable" | undefined) => Promise.resolve(kind === "unavailable" ? { kind: "unavailable" as const } : { kind: "token" as const, token: "fixture-key" });
  let counter = 0;
  const audit = { record: (entry: RunnerKit["audits"][number]) => Promise.resolve(void audits.push(entry)) };
  const runner = new GenerationRunner(
    proposals as never,
    { findActiveForJob: () => Promise.resolve(repository) } as never,
    { requireOwned: () => (options.shouldProductFail === true ? Promise.reject(new Error("boom")) : Promise.resolve({ slug: "acme-lms", stackType: "moodle5-portal" })) } as never,
    { revealProviderSecret: () => credential(options.llmKey), revealForGit: () => credential(options.gitKey) } as never,
    llm,
    workspaces,
    new ProposalGates({ verify: () => Promise.resolve("passed") } as never),
    audit as never,
    { run: <T>(work: () => Promise<T>) => work() } as never,
    { uuid: () => `00000000-0000-4000-8000-${String((counter += 1)).padStart(12, "0")}` } as never,
    { now: () => CLOCK_NOW },
    { get: (key: string) => config[key as keyof typeof config] } as never,
    new FactorySlots(DEFAULT_FACTORY_CONCURRENCY, DEFAULT_FACTORY_MAX_QUEUED),
  );
  return { runner, proposals, audits, llm, workspaces, audit };
}

