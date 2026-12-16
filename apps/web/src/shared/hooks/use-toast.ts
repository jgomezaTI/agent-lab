import { createContext, useContext, useMemo } from "react";
import type { ToastStore } from "./toast-store";

export const ToastContext = createContext<ToastStore | null>(null);

export interface ToastApi {
  readonly success: (title: string, description?: string) => void;
  readonly danger: (title: string, description?: string) => void;
  readonly info: (title: string, description?: string) => void;
}

const NOOP: ToastApi = { success: () => undefined, danger: () => undefined, info: () => undefined };

/** Raise a toast (spec 021 FR-022). Outside the AppShell's toast host it is a no-op, so isolated component tests keep working. */
export function useToast(): ToastApi {
  const store = useContext(ToastContext);
  return useMemo<ToastApi>(() => {
    if (store === null) return NOOP;
    const raise = (tone: "success" | "danger" | "info") => (title: string, description?: string): void => {
      store.push(description === undefined ? { tone, title } : { tone, title, description });
    };
    return { success: raise("success"), danger: raise("danger"), info: raise("info") };
  }, [store]);
}
