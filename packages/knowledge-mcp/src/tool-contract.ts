import { z } from "zod";
import { ToolError } from "./errors.js";
import type { KnowledgeBase } from "./knowledge.js";
import { MAX_RECORDS, MAX_RESULT_BYTES, SOURCE_ID_PATTERN, TICKET_ID_PATTERN, TOOL_NAME_PATTERN } from "./limits.js";

/**
 * Knowledge tool contract (MAS Slide 10): strict Zod input, Zod output, <= 50 records, fixed error codes.
 * It mirrors `defineSecureMasMcpTool` from `templates/mcp-mas-secure-tool/` for tools without an upstream:
 * the timeout, the audit line and the envelope live in `tool-runtime.ts`, so a tool only maps input to output.
 */
export interface ToolContext {
  readonly kb: KnowledgeBase;
  readonly signal: AbortSignal;
}

interface ToolRunResult {
  readonly output: Record<string, unknown>;
  readonly recordCount: number;
}

export interface KnowledgeTool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: z.ZodObject;
  readonly outputSchema: z.ZodObject;
  /** Strict parse (INVALID_INPUT with field names only), run, size cap, output self-check. */
  invoke(raw: unknown, context: ToolContext): Promise<ToolRunResult>;
}

/** `sourceId` lookup key: the spec pattern plus no `..` run (it is never a path, this is defense in depth). */
export const sourceIdSchema = z.string().regex(SOURCE_ID_PATTERN).refine((value) => !value.includes(".."), "dot_run");
export const ticketIdSchema = z.string().regex(TICKET_ID_PATTERN);
export const limitSchema = (fallback: number): z.ZodDefault<z.ZodNumber> => z.number().int().min(1).max(MAX_RECORDS).default(fallback);

export const citationShape = {
  sourceId: z.string(),
  title: z.string(),
  sectionHeading: z.string(),
  sectionId: z.string(),
  versionHash: z.string().regex(/^[0-9a-f]{64}$/),
};

function byteLength(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

/** Drops trailing `items` until the serialized result fits MAX_RESULT_BYTES; flags `isTruncated`. */
export function fitToBytes(output: Record<string, unknown>): Record<string, unknown> {
  const items = output["items"];
  if (!Array.isArray(items) || byteLength(output) <= MAX_RESULT_BYTES) return output;
  const kept = Array.from(items as unknown[]);
  while (kept.length > 0 && byteLength({ ...output, items: kept }) > MAX_RESULT_BYTES) kept.pop();
  return { ...output, items: kept, isTruncated: true };
}

/** Only the offending field names, never the values. */
function invalidFields(error: z.ZodError): string[] {
  return [...new Set(error.issues.map((issue) => issue.path.map(String).join(".") || "(root)"))].sort();
}

export function defineKnowledgeTool<I extends z.ZodObject, O extends z.ZodObject>(spec: {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: I;
  readonly outputSchema: O;
  readonly run: (input: z.output<I>, context: ToolContext) => Promise<{ output: z.input<O>; recordCount: number }>;
}): KnowledgeTool {
  if (!TOOL_NAME_PATTERN.test(spec.name)) throw new Error(`tool name breaks plataforma_recurso_accion: ${spec.name}`);
  return {
    name: spec.name,
    title: spec.title,
    description: spec.description,
    inputSchema: spec.inputSchema,
    outputSchema: spec.outputSchema,
    invoke: async (raw, context) => {
      const parsed = spec.inputSchema.safeParse(raw);
      if (!parsed.success) throw new ToolError("INVALID_INPUT", invalidFields(parsed.error));
      const result = await spec.run(parsed.data, context);
      const checked = spec.outputSchema.safeParse(fitToBytes(result.output));
      if (!checked.success) throw new ToolError("INTERNAL_ERROR");
      return { output: checked.data, recordCount: result.recordCount };
    },
  };
}
