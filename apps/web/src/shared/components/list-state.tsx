import { Skeleton } from "@agentlab/ui/components/skeleton";
import type { ReactElement, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ProblemMessage } from "./problem-message";

/** The parts of a TanStack query a list needs to pick its state. */
export interface ListQuery {
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly error: unknown;
  readonly refetch: () => Promise<unknown>;
}

const SKELETON_ROWS = ["a", "b", "c"] as const;

/**
 * Loading, error and empty states of a server list (spec 019 FR-006, FR-007): skeleton rows with
 * aria-busy, the es-CL ProblemMessage with "Reintentar" only for retryable errors (429, 5xx, network), the empty state, then the data.
 */
export function ListState({ query, isEmpty = false, empty = null, children }: { readonly query: ListQuery; readonly isEmpty?: boolean; readonly empty?: ReactNode; readonly children: ReactNode }): ReactElement {
  const { t } = useTranslation();
  if (query.isError) return <ProblemMessage error={query.error} onRetry={() => { void query.refetch(); }} />;
  if (query.isPending) {
    return (
      <div role="status" aria-busy="true" aria-label={t("common.loading")} className="flex flex-col gap-2">
        {SKELETON_ROWS.map((row) => <Skeleton key={row} className="h-10 w-full" />)}
      </div>
    );
  }
  return <>{isEmpty ? empty : children}</>;
}
