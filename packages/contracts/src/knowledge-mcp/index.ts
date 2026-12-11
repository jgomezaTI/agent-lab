import { z } from "zod";
import { paginationQuery } from "../pagination/index.js";

/**
 * Control plane of the per-client knowledge MCP servers (spec 017). AgentLab never imports the server:
 * it registers its internal URL, probes the MAS Slide 10 contract over HTTP and stores the corpus summary.
 */

/** The three read-only core tools every knowledge server must expose (custom ones may follow). */
export const KNOWLEDGE_CORE_TOOLS = ["knowledge_manual_search", "knowledge_section_get", "knowledge_source_list"] as const;

/** `CLIENT_ID` of the server container (same pattern as the server's own config). */
export const KNOWLEDGE_CLIENT_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{1,62}$/;

/** Slide 10 checks run by the probe, in order. Each one is pass/fail; the server is compliant when all pass. */
export const KNOWLEDGE_COMPLIANCE_CHECKS = [
  "healthz_ok",
  "client_id_match",
  "bearer_required",
  "tools_listed",
  "tool_names_valid",
  "limit_enforced",
  "corpus_listed",
] as const;
export type KnowledgeComplianceCheck = (typeof KNOWLEDGE_COMPLIANCE_CHECKS)[number];

export const KNOWLEDGE_SERVER_STATUSES = ["compliant", "non_compliant"] as const;
export type KnowledgeServerStatus = (typeof KNOWLEDGE_SERVER_STATUSES)[number];

export const KNOWLEDGE_SYNC_STATUSES = ["ok", "failed"] as const;
export type KnowledgeSyncStatus = (typeof KNOWLEDGE_SYNC_STATUSES)[number];

const MAX_BASE_URL = 200;

/** Internal origin only: http(s), no credentials, no path, query or fragment. The host allowlist is server-side. */
const baseUrlSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(MAX_BASE_URL)
  .regex(/^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/);

export const knowledgeServerRegisterSchema = z
  .object({
    customerId: z.uuid(),
    clientId: z.string().trim().regex(KNOWLEDGE_CLIENT_ID_PATTERN),
    baseUrl: baseUrlSchema,
    bearerSecretRefId: z.uuid(),
  })
  .strict();

export const knowledgeServerListQuery = paginationQuery(["createdAt", "clientId"]).extend({ customerId: z.uuid().optional() });

export type KnowledgeServerRegister = z.infer<typeof knowledgeServerRegisterSchema>;
export type KnowledgeServerListQuery = z.infer<typeof knowledgeServerListQuery>;

export interface KnowledgeComplianceResult {
  readonly check: KnowledgeComplianceCheck;
  readonly isPassing: boolean;
}

export interface KnowledgeServerView {
  readonly id: string;
  readonly customerId: string;
  readonly clientId: string;
  readonly baseUrl: string;
  readonly bearerSecretRefId: string;
  readonly status: KnowledgeServerStatus;
  readonly lastSyncStatus: KnowledgeSyncStatus;
  readonly lastErrorCode: string | null;
  readonly corpusVersionHash: string | null;
  readonly documentCount: number;
  readonly quarantinedCount: number;
  readonly toolNames: readonly string[];
  readonly checks: readonly KnowledgeComplianceResult[];
  readonly lastSyncedAt: string | null;
  readonly createdAt: string;
}

export const knowledgeServerResponseSchema: z.ZodType<KnowledgeServerView> = z.object({
  id: z.string(),
  customerId: z.string(),
  clientId: z.string(),
  baseUrl: z.string(),
  bearerSecretRefId: z.string(),
  status: z.enum(KNOWLEDGE_SERVER_STATUSES),
  lastSyncStatus: z.enum(KNOWLEDGE_SYNC_STATUSES),
  lastErrorCode: z.string().nullable(),
  corpusVersionHash: z.string().nullable(),
  documentCount: z.number().int(),
  quarantinedCount: z.number().int(),
  toolNames: z.array(z.string()),
  checks: z.array(z.object({ check: z.enum(KNOWLEDGE_COMPLIANCE_CHECKS), isPassing: z.boolean() })),
  lastSyncedAt: z.string().nullable(),
  createdAt: z.string(),
});

/** Validation message keys shared by the API problems and the web form. */
export const KNOWLEDGE_MESSAGES = {
  hostNotAllowed: { i18nKey: "knowledgeMcp.validation.hostNotAllowed" },
  probeFailed: { i18nKey: "knowledgeMcp.validation.probeFailed" },
  serverExists: { i18nKey: "knowledgeMcp.validation.serverExists" },
  secretMismatch: { i18nKey: "knowledgeMcp.validation.secretMismatch" },
} as const;
