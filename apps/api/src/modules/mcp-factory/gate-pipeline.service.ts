import { Injectable } from "@nestjs/common";
import { CONTRACT_CHECK_KEYS, type ContractCheckKey, type RiskTier } from "@agentlab/contracts/catalog";
import { GOLDEN_WRAPPER_PATH, type GateCategory, type GateFinding, type GateReport, type ProposalMode } from "@agentlab/contracts/mcp-factory";
import { contractChecks } from "../repo-scanner/index.js";
import { contentFindings } from "./content-scan.guard.js";
import { dependencyFindings } from "./dependency-allowlist.guard.js";
import { diffScopeFindings } from "./diff-scope.guard.js";
import { finding, toolFilePath, type GateInput, type VerificationStatus } from "./gates.token.js";
import type { StagedChanges, Workspace } from "./git-workspace.token.js";
import { contractFindings, wrapperDigest } from "./mcp-contract.guard.js";
import { TsVerifier } from "./ts-verifier.service.js";

function compliance(input: GateInput, main: string | null): Record<ContractCheckKey, boolean> {
  if (input.mode === "mcp_custom_tool" && main !== null) return contractChecks(main);
  return Object.fromEntries(CONTRACT_CHECK_KEYS.map((key) => [key, false])) as Record<ContractCheckKey, boolean>;
}

function verificationFindings(status: VerificationStatus | null, path: string): GateFinding[] {
  if (status === "failed") return [finding("VERIFY-001", "verify", path)];
  return status === "unavailable" ? [finding("VERIFY-002", "verify", path)] : [];
}

/**
 * The AI-Code Security & MAS Contract Gate: diff scope, contract, SCA, SAST, secrets, verification.
 * Pure: the same input always yields the same report (it runs at generation and again before push).
 */
export function runGates(input: GateInput, verification: VerificationStatus | null): GateReport {
  const mainPath = toolFilePath(input.toolName ?? "");
  const main = input.files.find((file) => file.path === mainPath)?.content ?? null;
  const findings: GateFinding[] = [...diffScopeFindings(input)];
  if (input.mode === "mcp_custom_tool" && main !== null) findings.push(...contractFindings(input, main, mainPath));
  findings.push(...dependencyFindings(input), ...contentFindings(input), ...verificationFindings(verification, mainPath));
  return { isPassed: findings.length === 0, findings, compliance: compliance(input, main) };
}

export interface GateAuditEvent {
  readonly eventKey: "mcp_factory.diff_scope_blocked" | "mcp_factory.contract_guard_failed" | "mcp_factory.security_gate_failed";
  readonly metadata: Readonly<Record<string, string>>;
}

const SECURITY: readonly GateCategory[] = ["sca", "sast", "secret"];
const LIST_LIMIT = 20;

function joined(values: readonly string[]): string {
  return [...new Set(values)].slice(0, LIST_LIMIT).join(",");
}

/** One audit event per failing gate family; counts and paths only, never content. */
export function gateAuditEvents(report: GateReport): GateAuditEvent[] {
  const of = (categories: readonly GateCategory[]): GateFinding[] => report.findings.filter((item) => categories.includes(item.category));
  const events: GateAuditEvent[] = [];
  const scope = of(["scope"]);
  if (scope.length > 0) events.push({ eventKey: "mcp_factory.diff_scope_blocked", metadata: { blockedPaths: joined(scope.map((item) => item.path)) } });
  const contract = of(["contract", "verify"]);
  if (contract.length > 0) events.push({ eventKey: "mcp_factory.contract_guard_failed", metadata: { violatedRules: joined(contract.map((item) => item.rule)) } });
  const security = of(SECURITY);
  if (security.length > 0) {
    events.push({
      eventKey: "mcp_factory.security_gate_failed",
      metadata: {
        sastFindingsCount: String(security.filter((item) => item.category === "sast").length),
        blockedImports: joined(security.filter((item) => item.category === "sca").map((item) => item.path.split(":").pop() ?? "")),
        credentialFindingsCount: String(security.filter((item) => item.category === "secret").length),
        violatedRules: joined(security.map((item) => item.rule)),
      },
    });
  }
  return events;
}

/** What the gates need to know about the proposal and its repository. */
export interface GateSpec {
  readonly mode: ProposalMode;
  readonly toolName: string | null;
  readonly riskTier: RiskTier;
  readonly allowedPaths: readonly string[];
  readonly forbiddenPaths: readonly string[];
}

export interface Evaluation {
  readonly staged: StagedChanges;
  readonly report: GateReport;
  readonly verification: VerificationStatus | null;
}

/** Stages the workspace and runs every gate on the exact tree that would be committed. */
@Injectable()
export class ProposalGates {
  constructor(private readonly verifier: TsVerifier) {}

  async evaluate(workspace: Workspace, spec: GateSpec): Promise<Evaluation> {
    const staged = await workspace.stagedChanges();
    const repoFiles = await workspace.trackedFiles();
    const wrapperSha256 = await this.wrapperSha256(workspace, spec.mode);
    const input: GateInput = { ...spec, files: staged.files, diffLength: staged.diffText.length, repoFiles, wrapperSha256 };
    const main = toolFilePath(spec.toolName ?? "");
    const hasMain = spec.mode === "mcp_custom_tool" && staged.files.some((file) => file.path === main && file.content !== null);
    const verification = hasMain ? await this.verifier.verify(workspace.dir, [main]) : null;
    return { staged, report: runGates(input, verification), verification };
  }

  /** Digest of the wrapper in the tree that would be committed (tools only; absent or unsafe: null). */
  private async wrapperSha256(workspace: Workspace, mode: ProposalMode): Promise<string | null> {
    if (mode !== "mcp_custom_tool") return null;
    const source = await workspace.readFile(GOLDEN_WRAPPER_PATH).catch(() => null);
    return source === null ? null : wrapperDigest(source);
  }
}
