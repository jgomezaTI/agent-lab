import { Injectable, Logger } from "@nestjs/common";
import { KNOWLEDGE_COMPLIANCE_CHECKS } from "@agentlab/contracts/knowledge-mcp";
import { failureOf, PROTOCOL_VERSION, startProbeRun } from "./knowledge-probe-run.service.js";
import type { KnowledgeCorpusSummary, KnowledgeProbe, KnowledgeProbeOutcome, KnowledgeProbeTarget } from "./knowledge-probe.token.js";

/** Slide 10 contract probe over plain fetch JSON-RPC (no MCP client dependency in the api). */
@Injectable()
export class HttpKnowledgeProbe implements KnowledgeProbe {
  async probe(target: KnowledgeProbeTarget): Promise<KnowledgeProbeOutcome> {
    const run = startProbeRun(target);
    let toolNames: string[] = [];
    let corpus: KnowledgeCorpusSummary | null = null;
    let errorCode: string | null = null;
    try {
      await run.health();
      if ((await run.post("tools/list", {}, false)).status === 401) run.passed.add("bearer_required");
      await run.result("initialize", { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "agentlab-catalog-probe", version: "1.0.0" } });
      toolNames = await run.tools();
      await run.limit();
      corpus = await run.corpus();
    } catch (error) {
      errorCode = failureOf(error).code;
      Logger.warn({ event: "knowledge_mcp.probe_failed", clientId: target.clientId, errorCode }, "HttpKnowledgeProbe");
    }
    return { checks: KNOWLEDGE_COMPLIANCE_CHECKS.map((check) => ({ check, isPassing: run.passed.has(check) })), toolNames, corpus, errorCode };
  }
}
