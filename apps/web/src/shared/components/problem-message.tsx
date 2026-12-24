import { Button } from "@agentlab/ui/components/button";
import { useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../api/http";

const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;
const HTTP_TOO_MANY = 429;
const HTTP_SERVER = 500;
const PROBLEM = {
  invalid: { i18nKey: "problem.invalid" },
  sessionExpired: { i18nKey: "problem.sessionExpired" },
  forbidden: { i18nKey: "problem.forbidden" },
  originRejected: { i18nKey: "auth.originRejected" },
  notFound: { i18nKey: "problem.notFound" },
  conflict: { i18nKey: "problem.conflict" },
  rateLimited: { i18nKey: "problem.rateLimited" },
  server: { i18nKey: "problem.server" },
  network: { i18nKey: "problem.network" },
  unavailable: { i18nKey: "problem.unavailable" },
} as const;
const BY_STATUS: Readonly<Record<number, { readonly i18nKey: string }>> = {
  [HTTP_BAD_REQUEST]: PROBLEM.invalid,
  [HTTP_UNAUTHORIZED]: PROBLEM.sessionExpired,
  [HTTP_FORBIDDEN]: PROBLEM.forbidden,
  [HTTP_NOT_FOUND]: PROBLEM.notFound,
  [HTTP_CONFLICT]: PROBLEM.conflict,
  [HTTP_UNPROCESSABLE]: PROBLEM.invalid,
  [HTTP_TOO_MANY]: PROBLEM.rateLimited,
};

const BY_CODE: Readonly<Record<string, { readonly i18nKey: string }>> = {
  repo_role_taken: { i18nKey: "repos.validation.duplicateRole" },
  repo_git_url_taken: { i18nKey: "repos.validation.duplicateGitUrl" },
  bound_to_customer_mcp_config: { i18nKey: "vault.revokeBlockedByCustomerMcp" },
  bound_to_repository: { i18nKey: "vault.revokeBlocked" },
  github_repo_already_exists: { i18nKey: "mcpProvisioning.errors.repoExists" },
  remote_init_failed: { i18nKey: "mcpProvisioning.errors.partialFailure" },
  mcp_repo_already_assigned: { i18nKey: "mcpProvisioning.errors.alreadyAssigned" },
  provisioning_in_progress: { i18nKey: "mcpProvisioning.errors.inProgress" },
  template_non_compliant: { i18nKey: "mcpProvisioning.errors.templateNonCompliant" },
  github_unauthorized: { i18nKey: "mcpProvisioning.errors.unauthorized" },
  github_rate_limited: { i18nKey: "problem.rateLimited" },
  github_timeout: { i18nKey: "mcpProvisioning.errors.timeout" },
  provisioning_timeout: { i18nKey: "mcpProvisioning.errors.timeout" },
  github_remote_failed: { i18nKey: "mcpProvisioning.errors.remoteFailed" },
  missing_org_credential: { i18nKey: "mcpProvisioning.hints.secretPermissionRequired" },
  bound_to_provisioning_job: { i18nKey: "vault.revokeBlockedByProvisioning" },
  github_owner_mismatch: { i18nKey: "mcpProvisioning.errors.ownerMismatch" },
  audit_log_failed: { i18nKey: "mcpProvisioning.errors.auditFailed" },
};

/** fetch() rejects with a TypeError when the server cannot be reached. */
export function isNetworkError(error: unknown): boolean {
  return error instanceof TypeError;
}

/** True when the API rejected a write due to Origin/CSRF guard (spec 026 FR-026, FR-030). */
export function isOriginOrCsrfRejection(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.status !== HTTP_FORBIDDEN) return false;
  return error.problem?.code === "origin_rejected" || error.problem?.code === "csrf_rejected";
}

/** es-CL message key for a failed request (spec 019 FR-009, 026 FR-030); the English API title is never shown. */
function specificCodeKey(error: ApiError): string | undefined {
  if (isOriginOrCsrfRejection(error)) return PROBLEM.originRejected.i18nKey;
  const code = error.problem?.errors?.[0]?.code;
  return code === undefined ? undefined : BY_CODE[code]?.i18nKey;
}

export function problemKey(error: unknown): string {
  if (isNetworkError(error)) return PROBLEM.network.i18nKey;
  if (!(error instanceof ApiError)) return PROBLEM.unavailable.i18nKey;
  const byCode = specificCodeKey(error);
  if (byCode !== undefined) return byCode;
  if (error.status >= HTTP_SERVER) return PROBLEM.server.i18nKey;
  return (BY_STATUS[error.status] ?? PROBLEM.unavailable).i18nKey;
}

/** "Reintentar" only where trying again can help: 429, 5xx, network and unknown failures. */
export function isRetryable(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  return error.status === HTTP_TOO_MANY || error.status >= HTTP_SERVER;
}

export function correlationOf(error: unknown): string | null {
  return error instanceof ApiError ? (error.problem?.correlationId ?? null) : null;
}

type CopyState = "idle" | "copied" | "failed";

const COPY_STATUS = { copied: { i18nKey: "problem.copied" }, failed: { i18nKey: "problem.copyFailed" } } as const;

export function CopyCode({ code }: { readonly code: string }): ReactElement {
  const { t } = useTranslation();
  const [state, setState] = useState<CopyState>("idle");
  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={() => {
        const clipboard = typeof navigator === "undefined" ? undefined : (navigator.clipboard as Clipboard | undefined);
        if (clipboard === undefined) {
          setState("failed");
          return;
        }
        clipboard.writeText(code).then(() => { setState("copied"); }, () => { setState("failed"); });
      }}>
        {t("problem.copy")}
      </Button>
      <span role="status" className={state === "failed" ? "text-[13px]" : "sr-only"}>{state === "idle" ? "" : t(COPY_STATUS[state].i18nKey)}</span>
    </>
  );
}

export function ProblemMessage({ error, onRetry = null }: { readonly error: unknown; readonly onRetry?: (() => void) | null }): ReactElement {
  const { t } = useTranslation();
  const code = correlationOf(error);
  return (
    <div role="alert" className="flex flex-col items-start gap-2 rounded-lg border border-border p-4">
      <p className="text-sm">{t(problemKey(error))}</p>
      {code === null ? null : (
        <p className="text-[13px] text-muted-foreground">
          {t("problem.code")} <code className="font-mono">{code}</code> <CopyCode code={code} />
        </p>
      )}
      {onRetry === null || !isRetryable(error) ? null : (
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          {t("dashboard.retry")}
        </Button>
      )}
    </div>
  );
}
