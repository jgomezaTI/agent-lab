import type { KnowledgeComplianceResult } from "@agentlab/contracts/knowledge-mcp";

/** What the probe needs: the internal origin, the expected `CLIENT_ID` and the bearer (never logged or stored). */
export interface KnowledgeProbeTarget {
  readonly baseUrl: string;
  readonly clientId: string;
  readonly token: string;
}

export interface KnowledgeCorpusSummary {
  readonly corpusVersionHash: string;
  readonly documentCount: number;
  readonly quarantinedCount: number;
}

/** Every Slide 10 check in order; `errorCode` names the first transport failure (`unreachable`, `timeout`, `bad_response`). */
export interface KnowledgeProbeOutcome {
  readonly checks: readonly KnowledgeComplianceResult[];
  readonly toolNames: readonly string[];
  readonly corpus: KnowledgeCorpusSummary | null;
  readonly errorCode: string | null;
}

export interface KnowledgeProbe {
  probe(target: KnowledgeProbeTarget): Promise<KnowledgeProbeOutcome>;
}

export const KNOWLEDGE_PROBE = Symbol("KNOWLEDGE_PROBE");
