/**
 * MAS Official Secure MCP Tool Wrapper (Golden Template)
 *
 * Security-by-construction wrapper implementing:
 * - MAS Platform Team MCP Contract (Slides 9-11: Node 26 LTS + TS, Zod, pino, 10s timeout, max 50 records)
 * - Salt Security AI-Generated Code Guardrails:
 *   1. Strict dependency allowlist (zero hallucinated/slopsquatted packages)
 *   2. Centralized Zod input/output validation (no unvalidated untrusted data)
 *   3. Mandatory 10s upstream timeout + SSRF host allowlist via upstreamFetch
 *   4. Hard 50-record cap on list payloads
 *   5. Single-line pino JSON audit with automatic Chilean PII & secret masking
 *   6. Mandatory dryRun + idempotencyId enforcement on write tools
 *   7. Normalized errors (never leaks stack traces, tokens, or internal URLs)
 *
 * AI generators MUST fill only the typed definition slots via `defineSecureMasMcpTool(...)`
 * and MUST NOT reimplement auth, fetch timeouts, logging, or error serialization.
 */

import { z } from "zod";
import type { Logger } from "pino";

export const MAS_TOOL_NAME_REGEX = /^[a-z][a-z0-9]*_[a-z][a-z0-9]*_[a-z][a-z0-9_]*$/;
export const MAX_RECORDS_PER_CALL = 50;
export const UPSTREAM_TIMEOUT_MS = 10_000;

export type McpRiskTier = "read_only" | "write_reversible" | "write_high_risk";

export interface NormalizedMcpError {
  code:
    | "INVALID_INPUT"
    | "UPSTREAM_TIMEOUT"
    | "UPSTREAM_ERROR"
    | "POLICY_DENIED"
    | "HOST_NOT_ALLOWED"
    | "INTERNAL_ERROR";
  message: string;
  retryable: boolean;
}

export interface SecureExecutionContext {
  readonly clientId: string;
  readonly actor: string;
  readonly ticketId?: string;
  /** Allowlisted, 10s-bounded fetch helper. Direct `fetch()` is disallowed in tools/custom/*.ts. */
  readonly upstreamFetch: (
    relativePath: string,
    init?: {
      method?: "GET" | "POST" | "PUT" | "PATCH";
      query?: Record<string, string | number | boolean | undefined>;
      body?: Record<string, unknown>;
    },
  ) => Promise<unknown>;
}

const PII_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b/g, "[REDACTED_RUT]"],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[REDACTED_EMAIL]"],
  [/Bearer\s+[A-Za-z0-9._\-~+/]+=*/gi, "Bearer [REDACTED_TOKEN]"],
  [/(ghp|github_pat|sk|xoxb|AIza)[A-Za-z0-9_\-]{12,}/g, "[REDACTED_SECRET]"],
];

export function maskPiiText(value: string): string {
  return PII_PATTERNS.reduce((acc, [pattern, replacement]) => acc.replace(pattern, replacement), value);
}

export function createAllowlistedUpstreamFetch(opts: {
  baseUrl: string;
  serviceToken: string;
  timeoutMs?: number;
}): SecureExecutionContext["upstreamFetch"] {
  const parsedBase = new URL(opts.baseUrl);
  if (parsedBase.protocol !== "https:" && parsedBase.hostname !== "127.0.0.1" && parsedBase.hostname !== "localhost") {
    throw new Error("Upstream baseUrl must use HTTPS in non-local environments");
  }
  const allowedOrigin = parsedBase.origin;
  const timeoutMs = Math.min(opts.timeoutMs ?? UPSTREAM_TIMEOUT_MS, UPSTREAM_TIMEOUT_MS);

  return async (relativePath, init) => {
    if (relativePath.includes("..") || /^https?:\/\//i.test(relativePath)) {
      const err: NormalizedMcpError = {
        code: "HOST_NOT_ALLOWED",
        message: "Relative upstream path required; absolute URLs and path traversal are forbidden.",
        retryable: false,
      };
      throw err;
    }

    const url = new URL(relativePath, allowedOrigin);
    if (url.origin !== allowedOrigin) {
      const err: NormalizedMcpError = {
        code: "HOST_NOT_ALLOWED",
        message: "Resolved upstream origin does not match configured client host allowlist.",
        retryable: false,
      };
      throw err;
    }

    if (init?.query) {
      for (const [k, v] of Object.entries(init.query)) {
        if (v !== undefined) {
          url.searchParams.set(k, String(v));
        }
      }
    }

    try {
      const response = await fetch(url, {
        method: init?.method ?? "GET",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: `Bearer ${opts.serviceToken}`,
        },
        body: init?.body ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        const err: NormalizedMcpError = {
          code: "UPSTREAM_ERROR",
          message: `Upstream responded with HTTP ${response.status}`,
          retryable: response.status >= 500 || response.status === 429,
        };
        throw err;
      }

      return await response.json();
    } catch (error) {
      if (error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError")) {
        const err: NormalizedMcpError = {
          code: "UPSTREAM_TIMEOUT",
          message: `Upstream request exceeded ${timeoutMs}ms timeout`,
          retryable: true,
        };
        throw err;
      }
      throw error;
    }
  };
}

const READ_ONLY_METHODS: readonly string[] = ["GET", "HEAD"];

/**
 * Binds the HTTP method policy of a risk tier to the fetch helper a handler receives. The method is read
 * once and passed on as a copy, so an alias (`const f = ctx.upstreamFetch`), `.call` or `.apply` still
 * goes through this check: a `read_only` tool can only send GET or HEAD.
 */
export function withRiskTierMethods(
  riskTier: McpRiskTier,
  upstreamFetch: SecureExecutionContext["upstreamFetch"],
): SecureExecutionContext["upstreamFetch"] {
  return async (relativePath, init) => {
    const method: unknown = init?.method ?? "GET";
    if (riskTier === "read_only" && (typeof method !== "string" || !READ_ONLY_METHODS.includes(method.toUpperCase()))) {
      const err: NormalizedMcpError = {
        code: "POLICY_DENIED",
        message: "Read-only tools may only send GET or HEAD requests upstream.",
        retryable: false,
      };
      throw err;
    }
    return upstreamFetch(relativePath, { ...init, method: method as "GET" });
  };
}

export const BaseWriteFieldsSchema = z.object({
  dryRun: z.boolean().default(true),
  idempotencyId: z.string().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/),
  ticketId: z.string().min(2).max(64),
  approverId: z.string().min(2).max(128).optional(),
});

export interface SecureMasMcpToolConfig<
  TInput extends z.ZodObject<z.ZodRawShape>,
  TOutput extends z.ZodTypeAny,
> {
  readonly name: string;
  readonly description: string;
  readonly riskTier: McpRiskTier;
  readonly inputSchema: TInput;
  readonly outputSchema: TOutput;
  readonly handler: (
    input: z.infer<TInput>,
    ctx: SecureExecutionContext,
  ) => Promise<z.infer<TOutput>>;
}

export function defineSecureMasMcpTool<
  TInput extends z.ZodObject<z.ZodRawShape>,
  TOutput extends z.ZodTypeAny,
>(config: SecureMasMcpToolConfig<TInput, TOutput>) {
  if (!MAS_TOOL_NAME_REGEX.test(config.name)) {
    throw new Error(`Invalid MAS MCP tool name "${config.name}". Expected plataforma_recurso_accion.`);
  }

  if (config.riskTier !== "read_only") {
    const shape = config.inputSchema.shape;
    if (!("dryRun" in shape) || !("idempotencyId" in shape) || !("ticketId" in shape)) {
      throw new Error(
        `Write tool "${config.name}" MUST include dryRun, idempotencyId, and ticketId in inputSchema.`,
      );
    }
  }

  return {
    ...config,
    async invoke(
      rawInput: unknown,
      ctx: SecureExecutionContext,
      auditLogger: Logger,
    ): Promise<
      | { ok: true; data: z.infer<TOutput> }
      | { ok: false; error: NormalizedMcpError }
    > {
      const startedAt = Date.now();
      const parsed = config.inputSchema.safeParse(rawInput);

      if (!parsed.success) {
        const error: NormalizedMcpError = {
          code: "INVALID_INPUT",
          message: maskPiiText(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")),
          retryable: false,
        };
        auditLogger.warn({
          event: "mcp_tool_call",
          clientId: ctx.clientId,
          actor: maskPiiText(ctx.actor),
          tool: config.name,
          riskTier: config.riskTier,
          ticketId: ctx.ticketId ?? null,
          result: "invalid_input",
          durationMs: Date.now() - startedAt,
        });
        return { ok: false, error };
      }

      const typedInput = parsed.data as Record<string, unknown>;
      if (config.riskTier === "write_high_risk" && typedInput.dryRun === false && !typedInput.approverId) {
        const error: NormalizedMcpError = {
          code: "POLICY_DENIED",
          message: "High-risk write execution with dryRun=false requires an explicit approverId.",
          retryable: false,
        };
        auditLogger.warn({
          event: "mcp_tool_call",
          clientId: ctx.clientId,
          actor: maskPiiText(ctx.actor),
          tool: config.name,
          riskTier: config.riskTier,
          ticketId: String(typedInput.ticketId ?? ctx.ticketId ?? ""),
          result: "policy_denied",
          durationMs: Date.now() - startedAt,
        });
        return { ok: false, error };
      }

      try {
        const guardedContext: SecureExecutionContext = { ...ctx, upstreamFetch: withRiskTierMethods(config.riskTier, ctx.upstreamFetch) };
        const rawOutput = await config.handler(parsed.data, guardedContext);
        const validatedOutput = config.outputSchema.parse(rawOutput);

        if (
          typeof validatedOutput === "object" &&
          validatedOutput !== null &&
          "items" in validatedOutput &&
          Array.isArray((validatedOutput as { items: unknown[] }).items) &&
          (validatedOutput as { items: unknown[] }).items.length > MAX_RECORDS_PER_CALL
        ) {
          throw {
            code: "POLICY_DENIED",
            message: `Tool output exceeded MAS maximum of ${MAX_RECORDS_PER_CALL} records per call.`,
            retryable: false,
          } satisfies NormalizedMcpError;
        }

        auditLogger.info({
          event: "mcp_tool_call",
          clientId: ctx.clientId,
          actor: maskPiiText(ctx.actor),
          tool: config.name,
          riskTier: config.riskTier,
          ticketId: String(typedInput.ticketId ?? ctx.ticketId ?? ""),
          dryRun: config.riskTier === "read_only" ? null : Boolean(typedInput.dryRun),
          result: "success",
          durationMs: Date.now() - startedAt,
        });
        return { ok: true, data: validatedOutput };
      } catch (err) {
        const normalized: NormalizedMcpError =
          typeof err === "object" && err !== null && "code" in err && "message" in err
            ? (err as NormalizedMcpError)
            : {
                code: "INTERNAL_ERROR",
                message: "Unexpected error executing MCP tool.",
                retryable: false,
              };

        auditLogger.error({
          event: "mcp_tool_call",
          clientId: ctx.clientId,
          actor: maskPiiText(ctx.actor),
          tool: config.name,
          riskTier: config.riskTier,
          ticketId: String(typedInput.ticketId ?? ctx.ticketId ?? ""),
          result: normalized.code.toLowerCase(),
          durationMs: Date.now() - startedAt,
        });
        return { ok: false, error: normalized };
      }
    },
  };
}
