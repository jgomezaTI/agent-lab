import type { RiskTier } from "@agentlab/contracts/catalog";
import type { GateCategory, GateFinding, GateRule, ProposalMode } from "@agentlab/contracts/mcp-factory";

/** One staged file of the workspace, as reported by git. */
export interface GateFile {
  readonly path: string;
  readonly changeType: "added" | "modified" | "deleted" | "other";
  readonly isBinary: boolean;
  /** Symlink, submodule or file-mode change. */
  readonly isSpecialMode: boolean;
  readonly linesAdded: number;
  readonly linesRemoved: number;
  /** Full new content for added/modified text files; null otherwise. */
  readonly content: string | null;
  readonly addedLines: readonly string[];
}

export interface GateInput {
  readonly mode: ProposalMode;
  readonly toolName: string | null;
  readonly riskTier: RiskTier;
  readonly files: readonly GateFile[];
  readonly diffLength: number;
  /** Files tracked in the base commit (relative imports must resolve to one of them or to a generated file). */
  readonly repoFiles: ReadonlySet<string>;
  readonly allowedPaths: readonly string[];
  readonly forbiddenPaths: readonly string[];
  /** Digest of the repository's golden wrapper after the change (`wrapperDigest`), null when absent. */
  readonly wrapperSha256: string | null;
}

export function finding(rule: GateRule, category: GateCategory, path: string): GateFinding {
  return { rule, category, path };
}

export function toolFilePath(toolName: string): string {
  return `tools/custom/${toolName}.ts`;
}

export function toolTestPaths(toolName: string): readonly string[] {
  return [`tools/custom/${toolName}.spec.ts`, `tools/custom/${toolName}.test.ts`];
}

export function isTestPath(path: string): boolean {
  return /\.(?:spec|test)\.ts$/.test(path);
}

/** Outcome of the in-process type check of the generated tool. */
export type VerificationStatus = "passed" | "failed" | "unavailable";
