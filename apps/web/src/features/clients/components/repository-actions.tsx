import type { RepositoryView } from "@agentlab/contracts/clients";
import type { ScanDiagnosticCode, ScanSnapshotView } from "@agentlab/contracts/scanner";
import { useRef, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { ActionResultDialog, type ActionResultPrimaryAction } from "../../../shared/components/action-result-dialog";
import { correlationOf, problemKey } from "../../../shared/components/problem-message";
import { RowActions, type RowAction } from "../../../shared/components/row-actions";
import { useToast } from "../../../shared/hooks/use-toast";
import { usePermission } from "../../auth/index";
import { useScanRepository } from "../api/clients";
import { SCAN_ERROR_LABELS } from "./labels";

export type OpenEditRepo = (repository: RepositoryView, trigger: HTMLElement | null) => void;

interface ScanFailureState {
  readonly description: string;
  readonly code: ScanDiagnosticCode | null;
  readonly correlationId: string | null;
  readonly trigger: HTMLElement | null;
}

const RETRYABLE_SCAN_CODES: readonly ScanDiagnosticCode[] = ["git_host_unreachable", "clone_timeout", "clone_failed"];

function buildPrimaryAction(params: {
  readonly failure: ScanFailureState | null;
  readonly repository: RepositoryView;
  readonly canEdit: boolean;
  readonly assignLabel: string;
  readonly retryLabel: string;
  readonly onAssign: (trigger: HTMLElement | null) => void;
  readonly onRetry: (trigger: HTMLElement | null) => void;
}): ActionResultPrimaryAction | null {
  const { failure, repository, canEdit, assignLabel, retryLabel, onAssign, onRetry } = params;
  if (failure === null) return null;
  const isSecretMissing =
    failure.code === "repo_auth_required" || (failure.code !== "git_host_not_allowed" && repository.secretRefId === null);
  if (isSecretMissing && canEdit) {
    const saved = failure.trigger;
    return { label: assignLabel, onSelect: () => { onAssign(saved); } };
  }
  if (failure.code !== null && RETRYABLE_SCAN_CODES.includes(failure.code)) {
    const saved = failure.trigger;
    return { label: retryLabel, onSelect: () => { onRetry(saved); } };
  }
  return null;
}

interface RepositoryScanInput {
  readonly repository: RepositoryView;
  readonly scan: ReturnType<typeof useScanRepository>;
  readonly toast: ReturnType<typeof useToast>;
  readonly setFailure: (failure: ScanFailureState) => void;
  readonly rememberTrigger: (trigger: HTMLElement | null) => void;
}

/** Runs the scan: success raises a toast, a failed snapshot or a request error opens ActionResultDialog with the safe diagnostic code. */
function useRepositoryScan({ repository, scan, toast, setFailure, rememberTrigger }: RepositoryScanInput): (trigger: HTMLElement | null) => void {
  const { t } = useTranslation();
return (trigger: HTMLElement | null): void => {
  rememberTrigger(trigger);
  scan.mutate(repository.id, {
    onSuccess: (snapshot: ScanSnapshotView) => {
      if (snapshot.status === "succeeded") {
        toast.success(
          t("scan.succeeded.toast", {
            files: snapshot.scannedFileCount,
            endpoints: snapshot.discoveredEndpoints.length,
            tools: snapshot.discoveredToolsCount,
          }),
        );
        return;
      }
      const code: ScanDiagnosticCode = snapshot.diagnostics.code ?? "clone_failed";
      setFailure({
        description: t(SCAN_ERROR_LABELS[code].i18nKey, { branch: snapshot.branch }),
        code,
        correlationId: null,
        trigger,
      });
    },
    onError: (error: unknown) => {
      setFailure({
        description: t(problemKey(error)),
        code: null,
        correlationId: correlationOf(error),
        trigger,
      });
    },
  });
};
}

export function RepositoryActions({
  repository,
  onEdit,
}: {
  readonly repository: RepositoryView;
  readonly onEdit: OpenEditRepo;
}): ReactElement {
  const { t } = useTranslation();
  const canScan = usePermission("repositorios:escanear");
  const canEdit = usePermission("repositorios:editar");
  const scan = useScanRepository();
  const toast = useToast();
  const [failure, setFailure] = useState<ScanFailureState | null>(null);
  const scanTriggerRef = useRef<HTMLElement | null>(null);

  const runScan = useRepositoryScan({ repository, scan, toast, setFailure, rememberTrigger: (trigger) => { scanTriggerRef.current = trigger; } });


  const actions: RowAction[] = [
    ...(canScan ? [{ id: "scan", label: t("repos.actions.scan"), icon: "scan-search" as const, isPending: scan.isPending, onSelect: (trigger: HTMLElement | null) => { runScan(trigger); } }] : []),
    ...(canEdit ? [{ id: "edit", label: t("repos.actions.edit"), icon: "pencil" as const, shouldMoveFocus: true, onSelect: (trigger: HTMLElement | null) => { onEdit(repository, trigger); } }] : []),
  ];

  const primaryAction = buildPrimaryAction({
    failure,
    repository,
    canEdit,
    assignLabel: t("actionResult.assignSecret"),
    retryLabel: t("actionResult.retry"),
    onAssign: (saved) => {
      setFailure(null);
      onEdit(repository, saved);
    },
    onRetry: (saved) => {
      setFailure(null);
      runScan(saved);
    },
  });
  return (
    <>
      <RowActions name={repository.gitUrl} actions={actions} />
      <ActionResultDialog
        isOpen={failure !== null}
        tone="error"
        title={t("scan.failed.title", { repository: repository.gitUrl })}
        description={failure !== null ? failure.description : ""}
        technicalCode={failure?.code ?? null}
        correlationId={failure?.correlationId ?? null}
        primaryAction={primaryAction}
        onClose={() => { setFailure(null); }}
        returnFocusTo={failure?.trigger ?? null}
      />
    </>
  );
}
