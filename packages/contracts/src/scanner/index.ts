import { z } from "zod";
import { BRANCH_PATTERN } from "../clients/index.js";

const MAX_REF = 100;

export const SCAN_STATUSES = ["succeeded", "failed"] as const;
export const SCAN_DIAGNOSTIC_CODES = [
  "clone_failed",
  "repo_auth_required",
  "git_auth_failed",
  "branch_not_found",
  "repository_not_found",
  "git_host_unreachable",
  "clone_timeout",
  "git_host_not_allowed",
  "file_limit_exceeded",
  "byte_limit_exceeded",
  "secret_unavailable",
  "secret_host_mismatch",
] as const;
export const ENDPOINT_KINDS = ["cakephp2", "moodle_service", "nestjs", "express", "python"] as const;

export type ScanStatus = (typeof SCAN_STATUSES)[number];
export type ScanDiagnosticCode = (typeof SCAN_DIAGNOSTIC_CODES)[number];
export type EndpointKind = (typeof ENDPOINT_KINDS)[number];

export const scanRequestSchema = z
  .object({ ref: z.string().min(1).max(MAX_REF).regex(BRANCH_PATTERN).optional() })
  .strict();

export type ScanRequest = z.infer<typeof scanRequestSchema>;

export interface DiscoveredEndpoint {
  readonly kind: EndpointKind;
  readonly method: string;
  readonly path: string;
  readonly file: string;
  readonly line: number;
}

export interface ScanDiagnostics {
  readonly code: ScanDiagnosticCode | null;
  readonly skippedSymlinks: number;
  readonly skippedBinaries: number;
  readonly skippedForbidden: number;
  readonly skippedLarge: number;
}

export interface ScanSnapshotView {
  readonly id: string;
  readonly customerId: string;
  readonly repositoryId: string;
  readonly commitSha: string | null;
  readonly branch: string;
  readonly scannedFileCount: number;
  readonly discoveredEndpoints: readonly DiscoveredEndpoint[];
  readonly discoveredToolsCount: number;
  readonly status: ScanStatus;
  readonly diagnostics: ScanDiagnostics;
  readonly createdAt: string;
}

export const scanSnapshotResponseSchema: z.ZodType<ScanSnapshotView> = z.object({
  id: z.string(),
  customerId: z.string(),
  repositoryId: z.string(),
  commitSha: z.string().nullable(),
  branch: z.string(),
  scannedFileCount: z.number().int(),
  discoveredEndpoints: z.array(
    z.object({ kind: z.enum(ENDPOINT_KINDS), method: z.string(), path: z.string(), file: z.string(), line: z.number().int() }),
  ),
  discoveredToolsCount: z.number().int(),
  status: z.enum(SCAN_STATUSES),
  diagnostics: z.object({
    code: z.enum(SCAN_DIAGNOSTIC_CODES).nullable(),
    skippedSymlinks: z.number().int(),
    skippedBinaries: z.number().int(),
    skippedForbidden: z.number().int(),
    skippedLarge: z.number().int(),
  }),
  createdAt: z.string(),
});
