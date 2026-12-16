import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { problemKey } from "../components/problem-message";
import { useToast } from "./use-toast";

const SAVE_FAILED = { i18nKey: "toast.saveFailed" } as const;

/**
 * Danger toast for a failed save (spec 021 FR-022, AC-16): "No se pudo guardar" plus the short es-CL cause from
 * the shared problem mapping. The form keeps its own inline message; the danger toast does not auto-close.
 */
export function useFailureToast(): (error: unknown) => void {
  const { t } = useTranslation();
  const toast = useToast();
  return useCallback((error: unknown) => { toast.danger(t(SAVE_FAILED.i18nKey), t(problemKey(error))); }, [t, toast]);
}
