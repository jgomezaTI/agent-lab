import { z } from "zod";
import { ToolError } from "../../errors.js";
import { CURSOR_PATTERN, DEFAULT_LIST_LIMIT, MAX_RECORDS } from "../../limits.js";
import { defineKnowledgeTool, limitSchema, ticketIdSchema } from "../../tool-contract.js";

const MAX_OFFSET_DIGITS = 7;
const MAX_CURSOR_CHARS = 16;
const OFFSET_TEXT = new RegExp(`^(?:0|[1-9][0-9]{0,${String(MAX_OFFSET_DIGITS - 1)}})$`);

/** Opaque cursor: base64url of the next offset. Anything else is INVALID_INPUT (tampering). */
export function encodeCursor(offset: number): string {
  return Buffer.from(String(offset), "utf8").toString("base64url");
}

export function decodeCursor(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  const text = CURSOR_PATTERN.test(cursor) ? Buffer.from(cursor, "base64url").toString("utf8") : "";
  if (!OFFSET_TEXT.test(text) || encodeCursor(Number(text)) !== cursor) throw new ToolError("INVALID_INPUT", ["cursor"]);
  return Number(text);
}

export const knowledgeSourceList = defineKnowledgeTool({
  name: "knowledge_source_list",
  title: "List indexed manuals and PRDs",
  description:
    "Paginated list of the Markdown manuals and PRDs indexed for this client, with versionHash per document and the " +
    "corpus summary (corpusVersionHash, documentCount, quarantinedDirectivesCount). Pass nextCursor to continue.",
  inputSchema: z
    .object({
      limit: limitSchema(DEFAULT_LIST_LIMIT),
      cursor: z.string().max(MAX_CURSOR_CHARS).optional(),
      ticketId: ticketIdSchema.optional(),
    })
    .strict(),
  outputSchema: z.object({
    items: z
      .array(
        z.object({
          sourceId: z.string(),
          title: z.string(),
          relativePath: z.string(),
          versionHash: z.string().regex(/^[0-9a-f]{64}$/),
          sectionCount: z.number().int().nonnegative(),
          indexedAt: z.string(),
        }),
      )
      .max(MAX_RECORDS),
    nextCursor: z.string().nullable(),
    total: z.number().int().nonnegative(),
    isTruncated: z.boolean(),
    corpus: z.object({
      clientId: z.string(),
      corpusVersionHash: z.string().regex(/^[0-9a-f]{64}$/),
      documentCount: z.number().int().nonnegative(),
      sectionCount: z.number().int().nonnegative(),
      quarantinedDirectivesCount: z.number().int().nonnegative(),
    }),
    untrustedReferenceData: z.literal(true),
  }),
  run: (input, { kb, signal }) => {
    signal.throwIfAborted();
    const offset = decodeCursor(input.cursor);
    const page = kb.listSources({ offset, limit: input.limit });
    if (offset > page.total) return Promise.reject(new ToolError("INVALID_INPUT", ["cursor"]));
    const next = offset + page.items.length;
    const output = { items: page.items, nextCursor: next < page.total ? encodeCursor(next) : null, total: page.total, isTruncated: false, corpus: kb.stats, untrustedReferenceData: true as const };
    return Promise.resolve({ output, recordCount: page.items.length });
  },
});
