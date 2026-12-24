import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { FormDialogState } from "./use-form-dialog";
import { useToast } from "./use-toast";

/** What a dialog saves; one copy key each so the toast agrees in gender ("Cliente creado", "Conexión creada"). */
export type SavedEntity =
  | "customer"
  | "customerMcpConfig"
  | "product"
  | "repository"
  | "secret"
  | "rotated"
  | "connection"
  | "rule"
  | "proposal"
  | "knowledgeServer"
  | "mcpRepositoryProvisioned";

const SAVED: Readonly<Record<SavedEntity, { readonly i18nKey: string }>> = {
  customer: { i18nKey: "toast.created.customer" },
  customerMcpConfig: { i18nKey: "toast.updated.customerMcpConfig" },
  product: { i18nKey: "toast.created.product" },
  repository: { i18nKey: "toast.created.repository" },
  secret: { i18nKey: "toast.created.secret" },
  rotated: { i18nKey: "toast.rotated" },
  connection: { i18nKey: "toast.created.connection" },
  rule: { i18nKey: "toast.created.rule" },
  proposal: { i18nKey: "toast.created.proposal" },
  knowledgeServer: { i18nKey: "toast.created.knowledgeServer" },
  mcpRepositoryProvisioned: { i18nKey: "toast.created.mcpRepositoryProvisioned" },
};

export interface SaveOutcome {
  readonly saved: () => boolean;
  readonly failed: () => void;
}

/**
 * Spec 022 FR-014 and D-10. Success: arm the entity's toast and close; the toast is flushed by an effect once the dialog
 * is closed (not a timer, so paused-clock tests still see it, plan 5.2 R3). Success with a held Back/Forward: toast now,
 * then proceed, then close (Javier 2026-12-16 16:56). Failure with a held move: reset it (Javier 2026-12-16 18:04).
 */
export function useSaveOutcome(dialog: FormDialogState, entity: SavedEntity): SaveOutcome {
  const { t } = useTranslation();
  const toast = useToast();
  const message = t(SAVED[entity].i18nKey);
  const { afterClose, close, isOpen, takeHistoryMove } = dialog;
  useEffect(() => {
    if (!isOpen) afterClose.flush();
  }, [isOpen, afterClose]);
  const saved = useCallback((): boolean => {
    const move = takeHistoryMove();
    if (move === null) {
      afterClose.arm(() => { toast.success(message); });
      close();
      return false;
    }
    toast.success(message);
    move.proceed();
    close();
    return true;
  }, [afterClose, close, toast, message, takeHistoryMove]);
  const failed = useCallback((): void => { takeHistoryMove()?.reset(); }, [takeHistoryMove]);
  return useMemo(() => ({ saved, failed }), [saved, failed]);
}
