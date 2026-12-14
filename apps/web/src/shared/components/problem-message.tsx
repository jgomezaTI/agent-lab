import { Button } from "@agentlab/ui/components/button";
import { useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../api/http";

const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const PROBLEM = {
  forbidden: { i18nKey: "problem.forbidden" },
  notFound: { i18nKey: "problem.notFound" },
  conflict: { i18nKey: "problem.conflict" },
  unavailable: { i18nKey: "problem.unavailable" },
} as const;

/** es-CL message key for a failed request; the English API title is never shown (spec 019 AC-07). */
export function problemKey(error: unknown): string {
  const status = error instanceof ApiError ? error.status : 0;
  if (status === HTTP_FORBIDDEN) return PROBLEM.forbidden.i18nKey;
  if (status === HTTP_NOT_FOUND) return PROBLEM.notFound.i18nKey;
  if (status === HTTP_CONFLICT) return PROBLEM.conflict.i18nKey;
  return PROBLEM.unavailable.i18nKey;
}

function correlationOf(error: unknown): string | null {
  return error instanceof ApiError ? (error.problem?.correlationId ?? null) : null;
}

function CopyCode({ code }: { readonly code: string }): ReactElement {
  const { t } = useTranslation();
  const [isCopied, setIsCopied] = useState(false);
  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={() => {
        void navigator.clipboard.writeText(code).then(() => { setIsCopied(true); });
      }}>
        {t("problem.copy")}
      </Button>
      <span role="status" className="sr-only">{isCopied ? t("problem.copied") : ""}</span>
    </>
  );
}

export function ProblemMessage({ error, onRetry = null }: { readonly error: unknown; readonly onRetry?: (() => void) | null }): ReactElement {
  const { t } = useTranslation();
  const code = correlationOf(error);
  const isForbidden = error instanceof ApiError && error.status === HTTP_FORBIDDEN;
  return (
    <div role="alert" className="flex flex-col items-start gap-2 rounded-lg border border-border p-4">
      <p className="text-sm">{t(problemKey(error))}</p>
      {code === null ? null : (
        <p className="text-[13px] text-muted-foreground">
          {t("problem.code")} <code className="font-mono">{code}</code> <CopyCode code={code} />
        </p>
      )}
      {onRetry === null || isForbidden ? null : (
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          {t("dashboard.retry")}
        </Button>
      )}
    </div>
  );
}
