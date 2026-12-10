/**
 * Golden Template Example: Risk-Tiered Write Custom MCP Tool (`tools/custom/<plataforma>_<recurso>_<accion>.ts`)
 *
 * Enforces MAS Slide 11 + Salt Security write rules:
 * - Extends `BaseWriteFieldsSchema` (`dryRun` default `true`, `idempotencyId`, `ticketId`, `approverId`)
 * - Never returns or logs secrets/passwords
 * - Simulates impact when `dryRun: true` without mutating upstream state
 */

import { z } from "zod";
import {
  BaseWriteFieldsSchema,
  defineSecureMasMcpTool,
} from "./secure-tool-wrapper";

export const ExampleWriteToolInputSchema = BaseWriteFieldsSchema.extend({
  targetEntityId: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/),
  targetState: z.enum(["active", "suspended"]),
});

export const ExampleWriteToolOutputSchema = z.object({
  executed: z.boolean(),
  dryRun: z.boolean(),
  idempotencyId: z.string(),
  summary: z.string(),
});

export const examplePlatformResourceUpdateTool = defineSecureMasMcpTool({
  name: "plataforma_recurso_actualizar",
  description: "Updates a reversible client resource state with mandatory dry-run simulation and idempotency.",
  riskTier: "write_reversible",
  inputSchema: ExampleWriteToolInputSchema,
  outputSchema: ExampleWriteToolOutputSchema,
  async handler(input, ctx) {
    if (input.dryRun) {
      return {
        executed: false,
        dryRun: true,
        idempotencyId: input.idempotencyId,
        summary: `Dry-run: would update entity ${input.targetEntityId} to state ${input.targetState}.`,
      };
    }

    await ctx.upstreamFetch(`/api/v1/resources/${encodeURIComponent(input.targetEntityId)}`, {
      method: "PATCH",
      body: {
        state: input.targetState,
        idempotencyId: input.idempotencyId,
        ticketId: input.ticketId,
      },
    });

    return {
      executed: true,
      dryRun: false,
      idempotencyId: input.idempotencyId,
      summary: `Updated entity ${input.targetEntityId} to state ${input.targetState}.`,
    };
  },
});
