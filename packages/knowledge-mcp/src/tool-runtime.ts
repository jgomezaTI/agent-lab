import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { AuditLogger } from "./audit.js";
import { envelopeFor, toToolError } from "./errors.js";
import type { KnowledgeBase } from "./knowledge.js";
import { TICKET_ID_PATTERN } from "./limits.js";
import type { KnowledgeTool } from "./tool-contract.js";

const MAX_AUDIT_TICKET_CHARS = 64;

/** Per-request scope: the immutable index, the audit sink, the effective timeout and the caller. */
export interface ToolCallScope {
  readonly kb: KnowledgeBase;
  readonly logger: AuditLogger;
  readonly timeoutMs: number;
  readonly actor: string;
  readonly now: () => number;
}

/** Rejects with the signal's `TimeoutError` when `ms` elapses first (AbortSignal.timeout, no manual timer). */
export async function withTimeout<T>(work: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const signal = AbortSignal.timeout(ms);
  const expired = new Promise<never>((_resolve, reject) => {
    signal.addEventListener("abort", () => { reject(signal.reason instanceof Error ? signal.reason : new Error("timeout")); }, { once: true });
  });
  return Promise.race([work(signal), expired]);
}

const INVALID_TICKET = "[invalid]";

function ticketOf(raw: unknown): string | null {
  if (typeof raw !== "object" || raw === null) return null;
  const value = (raw as { ticketId?: unknown }).ticketId;
  if (typeof value !== "string") return null;
  // Only a well-formed ticket id reaches the log; anything else (possibly PII the masks miss) is replaced.
  return TICKET_ID_PATTERN.test(value) ? value.slice(0, MAX_AUDIT_TICKET_CHARS) : INVALID_TICKET;
}

/**
 * Runs one tool call: hard timeout, normalized envelope, exactly one audit line on success and on error.
 * Errors carry no structured content (the client validates structured content against the output schema).
 */
export async function runTool(tool: KnowledgeTool, raw: unknown, scope: ToolCallScope): Promise<CallToolResult> {
  const started = scope.now();
  const base = { actor: scope.actor, tool: tool.name, ticketId: ticketOf(raw) };
  try {
    const result = await withTimeout((signal) => tool.invoke(raw, { kb: scope.kb, signal }), scope.timeoutMs);
    scope.logger.toolCall({ ...base, result: "success", errorCode: null, durationMs: scope.now() - started, recordCount: result.recordCount });
    return { content: [{ type: "text", text: JSON.stringify(result.output) }], structuredContent: result.output };
  } catch (error) {
    const failure = toToolError(error);
    scope.logger.toolCall({ ...base, result: "error", errorCode: failure.code, durationMs: scope.now() - started, recordCount: 0 });
    const envelope = { ...envelopeFor(failure.code), ...(failure.fields.length > 0 ? { fields: failure.fields } : {}) };
    return { content: [{ type: "text", text: JSON.stringify(envelope) }], isError: true };
  }
}
