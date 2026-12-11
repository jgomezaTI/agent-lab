/** Normalized error envelope `{ code, message, retryable }` (FR-004). Messages are fixed: no input is echoed. */
export type ToolErrorCode = "INVALID_INPUT" | "NOT_FOUND" | "UPSTREAM_TIMEOUT" | "INTERNAL_ERROR";

const ENVELOPES = {
  INVALID_INPUT: { code: "INVALID_INPUT", message: "The tool input failed validation.", retryable: false },
  NOT_FOUND: { code: "NOT_FOUND", message: "No indexed section matches that citation.", retryable: false },
  UPSTREAM_TIMEOUT: { code: "UPSTREAM_TIMEOUT", message: "The knowledge index did not answer in time.", retryable: true },
  INTERNAL_ERROR: { code: "INTERNAL_ERROR", message: "The tool failed unexpectedly.", retryable: false },
} as const satisfies Record<ToolErrorCode, Readonly<Record<string, string | boolean>>>;

/** `{ code, message, retryable }`: the spec field names (FR-004), typed from the table above. */
export type ToolErrorEnvelope = (typeof ENVELOPES)[ToolErrorCode];

export function envelopeFor(code: ToolErrorCode): ToolErrorEnvelope {
  return ENVELOPES[code];
}

/** A failure with a stable code. `fields` lists the offending input paths (names only, never values). */
export class ToolError extends Error {
  constructor(
    readonly code: ToolErrorCode,
    readonly fields: readonly string[] = [],
  ) {
    super(code);
    this.name = "ToolError";
  }
}

export function toToolError(error: unknown): ToolError {
  if (error instanceof ToolError) return error;
  const name = error instanceof Error ? error.name : "";
  return new ToolError(name === "TimeoutError" || name === "AbortError" ? "UPSTREAM_TIMEOUT" : "INTERNAL_ERROR");
}
