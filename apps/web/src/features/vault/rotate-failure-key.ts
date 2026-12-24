import { ApiError } from "../../shared/api/http";
import { problemKey } from "../../shared/components/problem-message";

/** B7: a rotation blocked by an in-flight MCP repository creation must not read "No se puede revocar…". */
const ROTATE_BLOCKED_BY_PROVISIONING = { i18nKey: "vault.rotateBlockedByProvisioning" } as const;
const ROTATE_FAILURE_KEYS: Readonly<Record<string, string>> = { bound_to_provisioning_job: ROTATE_BLOCKED_BY_PROVISIONING.i18nKey };

export function rotateFailureKey(error: unknown): string {
  const fallback = problemKey(error);
  const code = error instanceof ApiError ? (error.problem?.errors?.[0]?.code ?? "") : "";
  return Object.hasOwn(ROTATE_FAILURE_KEYS, code) ? ROTATE_FAILURE_KEYS[code] ?? fallback : fallback;
}
