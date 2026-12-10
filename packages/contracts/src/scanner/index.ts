import { z } from "zod";
import { BRANCH_PATTERN } from "../clients/index.js";

const MAX_REF = 100;

export const SCAN_STATUSES = ["succeeded", "failed"] as const;
export const SCAN_DIAGNOSTIC_CODES = ["clone_failed", "file_limit_exceeded", "secret_unavailable"] as const;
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
