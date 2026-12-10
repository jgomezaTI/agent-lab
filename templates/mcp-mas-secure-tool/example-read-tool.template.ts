/**
 * Golden Template Example: Read-Only Custom MCP Tool (`tools/custom/<plataforma>_<recurso>_<accion>.ts`)
 *
 * Allowed imports ONLY:
 * - "zod"
 * - "../secure-tool-wrapper" (or client repo's shared wrapper/audit module)
 *
 * Forbidden in generated tools:
 * - Direct `fetch()` (must use `ctx.upstreamFetch`)
 * - `child_process`, `fs`, `eval`, `new Function`, raw SQL clients, unlisted npm packages
 * - Hardcoded secrets, tokens, passwords, or internal URLs
 * - `console.log` / unmasked PII logging
 */

import { z } from "zod";
import {
  defineSecureMasMcpTool,
  MAX_RECORDS_PER_CALL,
} from "./secure-tool-wrapper";

export const ExampleReadToolInputSchema = z.object({
  resourceFilter: z.string().trim().min(1).max(120),
  limit: z.number().int().min(1).max(MAX_RECORDS_PER_CALL).default(20),
  page: z.number().int().min(1).default(1),
  ticketId: z.string().min(2).max(64).optional(),
});

export const ExampleReadToolOutputSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        status: z.string(),
      }),
    )
    .max(MAX_RECORDS_PER_CALL),
  total: z.number().int().min(0),
  page: z.number().int().min(1),
});

export const examplePlatformResourceListTool = defineSecureMasMcpTool({
  name: "plataforma_recurso_listar",
  description: "Lists resources for the configured client with strict pagination (max 50 records).",
  riskTier: "read_only",
  inputSchema: ExampleReadToolInputSchema,
  outputSchema: ExampleReadToolOutputSchema,
  async handler(input, ctx) {
    const raw = (await ctx.upstreamFetch("/api/v1/resources", {
      method: "GET",
      query: {
        filter: input.resourceFilter,
        limit: input.limit,
        page: input.page,
      },
    })) as { items?: Array<{ id: string; label: string; status: string }>; total?: number };

    const items = (raw.items ?? []).slice(0, MAX_RECORDS_PER_CALL);
    return {
      items,
      total: raw.total ?? items.length,
      page: input.page,
    };
  },
});
