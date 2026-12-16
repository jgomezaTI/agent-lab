import { useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";
import type { FormDialogState } from "./use-form-dialog";
import { useToast } from "./use-toast";

/** What a dialog saves; one copy key each so the toast agrees in gender ("Cliente creado", "Conexión creada"). */
export type SavedEntity = "customer" | "product" | "repository" | "secret" | "rotated" | "connection" | "rule" | "proposal" | "knowledgeServer";

const SAVED: Readonly<Record<SavedEntity, { readonly i18nKey: string }>> = {
  customer: { i18nKey: "toast.created.customer" },
  product: { i18nKey: "toast.created.product" },
  repository: { i18nKey: "toast.created.repository" },
  secret: { i18nKey: "toast.created.secret" },
  rotated: { i18nKey: "toast.rotated" },
  connection: { i18nKey: "toast.created.connection" },
  rule: { i18nKey: "toast.created.rule" },
  proposal: { i18nKey: "toast.created.proposal" },
  knowledgeServer: { i18nKey: "toast.created.knowledgeServer" },
};

/** Arms the entity's success toast and closes; the toast is flushed once the dialog is closed (spec 022 FR-014). */
export function useSuccessToast(dialog: FormDialogState, entity: SavedEntity): () => void {
  const { t } = useTranslation();
  const toast = useToast();
  const message = t(SAVED[entity].i18nKey);
  const { afterClose, close, isOpen } = dialog;
  // The toast is raised after the close by an effect, not a timer, so paused-clock tests still see it (plan 5.2, R3).
  useEffect(() => {
    if (!isOpen) afterClose.flush();
  }, [isOpen, afterClose]);
  return useCallback((): void => {
    afterClose.arm(() => { toast.success(message); });
    close();
  }, [afterClose, close, toast, message]);
}
