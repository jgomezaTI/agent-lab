import { createHash, randomBytes } from "node:crypto";
import { TOOL_NAME_PATTERN } from "@agentlab/contracts/catalog";
import { KNOWLEDGE_CORE_TOOLS, type KnowledgeComplianceCheck } from "@agentlab/contracts/knowledge-mcp";
import { z } from "zod";
import type { KnowledgeCorpusSummary, KnowledgeProbeTarget } from "./knowledge-probe.token.js";

/** Whole probe budget (Slide 10: 10 s). One signal bounds every request, so the sum never exceeds it. */
const KNOWLEDGE_PROBE_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 262_144;
const MAX_PAGES = 100;
const PAGE_LIMIT = 50;
const OVER_LIMIT = 200;
/** Core tools plus room for custom ones; a longer list is a malformed answer. */
const MAX_TOOLS = 100;
export const PROTOCOL_VERSION = "2025-06-18";

const healthResponse = z.object({ status: z.literal("ok"), clientId: z.string() });
const rpcResponse = z.object({ result: z.unknown().optional(), error: z.unknown().optional() });
const toolsResponse = z.object({ tools: z.array(z.object({ name: z.string() })).max(MAX_TOOLS) });
const errorResultResponse = z.object({ isError: z.literal(true), content: z.array(z.object({ text: z.string() })).min(1) });
const envelopeResponse = z.object({ code: z.string() });
const pageResponse = z.object({
  structuredContent: z.object({
    items: z.array(z.object({ sourceId: z.string(), versionHash: z.string() })).max(PAGE_LIMIT),
    nextCursor: z.string().nullable(),
    total: z.number().int().nonnegative(),
    corpus: z.object({ corpusVersionHash: z.string().regex(/^[0-9a-f]{64}$/), documentCount: z.number().int().nonnegative(), quarantinedDirectivesCount: z.number().int().nonnegative() }),
  }),
});

export class ProbeFailure extends Error {
  constructor(readonly code: "unreachable" | "timeout" | "bad_response") {
    super(code);
  }
}

export function failureOf(error: unknown): ProbeFailure {
  if (error instanceof ProbeFailure) return error;
  const name = error instanceof Error ? error.name : "";
  if (name === "TimeoutError" || name === "AbortError") return new ProbeFailure("timeout");
  return new ProbeFailure(error instanceof SyntaxError || error instanceof z.ZodError ? "bad_response" : "unreachable");
}

/** Reads at most MAX_RESPONSE_BYTES: a longer body is cancelled and reported as a bad response. */
async function cappedJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (reader === undefined) throw new ProbeFailure("bad_response");
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    total += next.value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new ProbeFailure("bad_response");
    }
    chunks.push(next.value);
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  return parsed;
}

const UNAUTHORIZED = 401;
const TOOLS_LIST = "tools/list";
const RANDOM_BEARER_BYTES = 32;

/** Same recipe as the server: sha256 over the sorted `sourceId:versionHash` lines. */
export function corpusHash(items: readonly { sourceId: string; versionHash: string }[]): string {
  const lines = items.map((item) => `${item.sourceId}:${item.versionHash}\n`).sort();
  return createHash("sha256").update(lines.join("")).digest("hex");
}

/** One probe run: a fresh request id counter, one shared deadline, no redirects (the bearer never follows a Location). */
export class ProbeRun {
  private id = 0;
  private readonly signal = AbortSignal.timeout(KNOWLEDGE_PROBE_TIMEOUT_MS);
  readonly passed = new Set<KnowledgeComplianceCheck>();

  constructor(private readonly target: KnowledgeProbeTarget) {}

  async health(): Promise<void> {
    const response = await fetch(`${this.target.baseUrl}/healthz`, { redirect: "error", signal: this.signal });
    if (response.status !== 200) {
      await response.body?.cancel();
      return;
    }
    const body = healthResponse.parse(await cappedJson(response));
    this.passed.add("healthz_ok");
    if (body.clientId === this.target.clientId) this.passed.add("client_id_match");
  }

  /** Review M4: both a missing and a random (wrong) bearer must get 401; the bodies are drained, not read. */
  async bearerRequired(): Promise<void> {
    const missing = await this.post(TOOLS_LIST, {}, null);
    await missing.body?.cancel();
    const wrong = await this.post(TOOLS_LIST, {}, randomBytes(RANDOM_BEARER_BYTES).toString("hex"));
    await wrong.body?.cancel();
    if (missing.status === UNAUTHORIZED && wrong.status === UNAUTHORIZED) this.passed.add("bearer_required");
  }

  async post(method: string, params: unknown, bearer: string | null = this.target.token): Promise<Response> {
    this.id += 1;
    const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": PROTOCOL_VERSION, "x-actor-id": "agentlab-catalog-probe" };
    if (bearer !== null) headers["authorization"] = `Bearer ${bearer}`;
    return fetch(`${this.target.baseUrl}/mcp`, { method: "POST", redirect: "error", signal: this.signal, headers, body: JSON.stringify({ jsonrpc: "2.0", id: this.id, method, params }) });
  }

  async result(method: string, params: unknown): Promise<unknown> {
    const response = await this.post(method, params);
    if (response.status !== 200) throw new ProbeFailure("bad_response");
    const body = rpcResponse.parse(await cappedJson(response));
    if (body.error !== undefined || body.result === undefined) throw new ProbeFailure("bad_response");
    return body.result;
  }

  async tools(): Promise<string[]> {
    const names = toolsResponse.parse(await this.result(TOOLS_LIST, {})).tools.map((tool) => tool.name);
    if (KNOWLEDGE_CORE_TOOLS.every((name) => names.includes(name))) this.passed.add("tools_listed");
    if (names.length > 0 && names.every((name) => TOOL_NAME_PATTERN.test(name))) this.passed.add("tool_names_valid");
    return names;
  }

  async limit(): Promise<void> {
    const outcome = errorResultResponse.safeParse(await this.result("tools/call", { name: "knowledge_manual_search", arguments: { query: "agentlab probe", limit: OVER_LIMIT } }));
    const text = outcome.success ? outcome.data.content[0]?.text ?? "" : "";
    if (outcome.success && envelopeResponse.safeParse(JSON.parse(text)).data?.code === "INVALID_INPUT") this.passed.add("limit_enforced");
  }

  /** Pages the whole source list and recomputes the corpus hash: it must match what the server reports. */
  async corpus(): Promise<KnowledgeCorpusSummary> {
    const items: { sourceId: string; versionHash: string }[] = [];
    let cursor: string | null = null;
    let page: z.infer<typeof pageResponse>["structuredContent"] | undefined;
    for (let index = 0; index < MAX_PAGES && (index === 0 || cursor !== null); index += 1) {
      const args: Record<string, unknown> = cursor === null ? { limit: PAGE_LIMIT } : { limit: PAGE_LIMIT, cursor };
      page = pageResponse.parse(await this.result("tools/call", { name: "knowledge_source_list", arguments: args })).structuredContent;
      items.push(...page.items);
      cursor = page.nextCursor;
    }
    if (page === undefined) throw new ProbeFailure("bad_response");
    const summary = { corpusVersionHash: page.corpus.corpusVersionHash, documentCount: page.corpus.documentCount, quarantinedCount: page.corpus.quarantinedDirectivesCount };
    if (cursor === null && items.length === page.total && page.total === summary.documentCount && corpusHash(items) === summary.corpusVersionHash) this.passed.add("corpus_listed");
    return summary;
  }
}

/** A fresh run per probe (its own deadline and request ids). */
export function startProbeRun(target: KnowledgeProbeTarget): ProbeRun {
  return new ProbeRun(target);
}
