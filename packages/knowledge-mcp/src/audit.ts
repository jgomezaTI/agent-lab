import { pino, type DestinationStream, type Logger } from "pino";
import type { ToolErrorCode } from "./errors.js";
import { maskPii } from "./pii.js";

/** One line per tool call (FR-006). `ticketId` and `actor` are masked; the query text is never logged. */
interface ToolAuditLine {
  readonly actor: string;
  readonly tool: string;
  readonly ticketId: string | null;
  readonly result: "success" | "error";
  readonly errorCode: ToolErrorCode | null;
  readonly durationMs: number;
  readonly recordCount: number;
}

type AuthRejectReason = "missing_token" | "invalid_token" | "rate_limited";

export interface AuditLogger {
  toolCall(line: ToolAuditLine): void;
  authRejected(reason: AuthRejectReason): void;
  /** Operational events (boot, corpus stats, shutdown). Never carries document text. */
  info(event: string, fields: Readonly<Record<string, string | number | boolean>>): void;
  error(event: string, fields: Readonly<Record<string, string | number | boolean>>): void;
}

function masked(fields: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, typeof value === "string" ? maskPii(value) : value]));
}

/** Header names pino must never print, even if a future caller logs a request object. */
const REDACT_PATHS = ["authorization", "*.authorization", "headers.authorization", "req.headers.authorization", "token", "*.token"];

/**
 * pino JSON to stdout (CloudWatch). `timestamp` is ISO-8601; `base` is only the service and client id
 * (no hostname or pid). Every string value is PII-masked before pino serializes it.
 */
export function createAuditLogger(options: { clientId: string; level: string; destination?: DestinationStream }): AuditLogger {
  const logger: Logger = pino(
    {
      level: options.level,
      base: { service: "knowledge-mcp", clientId: options.clientId },
      timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
      messageKey: "event",
      redact: { paths: REDACT_PATHS, censor: "[REDACTED]" },
      formatters: { level: (label) => ({ level: label }) },
    },
    options.destination ?? pino.destination({ dest: 1, sync: true }),
  );
  return {
    toolCall: (line) => {
      logger.info(masked({ ...line }), "mcp_tool_call");
    },
    authRejected: (reason) => {
      logger.warn({ reason }, "mcp_auth_rejected");
    },
    info: (event, fields) => {
      logger.info(masked(fields), event);
    },
    error: (event, fields) => {
      logger.error(masked(fields), event);
    },
  };
}
