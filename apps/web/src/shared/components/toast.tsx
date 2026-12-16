import { Toast, ToastClose, ToastDescription, ToastProvider, ToastTitle, ToastViewport } from "@agentlab/ui/components/toast";
import { useState, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Icon, type IconName } from "../../icons";
import { ToastStore, type ToastItem, type ToastTone } from "../hooks/toast-store";
import { ToastContext } from "../hooks/use-toast";

/** Success and info close after 5 s (paused on hover and focus by Radix); danger stays until closed (spec 021 FR-022). */
const AUTO_CLOSE_MS = 5000;
const TONES: Readonly<Record<ToastTone, { readonly icon: IconName; readonly ink: string }>> = {
  success: { icon: "check", ink: "text-success-ink" },
  danger: { icon: "alert", ink: "text-danger-ink" },
  info: { icon: "info", ink: "text-info-ink" },
};

/**
 * Spec 021 AC-18: Escape closes a toast only when focus is inside it. Radix also closes the top toast on an Escape from
 * anywhere once its layer is the highest; after a form dialog closes (spec 022) that is the case, so it is cancelled here.
 */
function keepUnlessFocusInside(event: KeyboardEvent): void {
  const toast = event.target instanceof Element ? event.target.closest("li[data-tone]") : null;
  if (toast === null) event.preventDefault();
}

function ToastCard({ item, onClose }: { readonly item: ToastItem; readonly onClose: (id: string) => void }): ReactElement {
  const { t } = useTranslation();
  const isDanger = item.tone === "danger";
  return (
    <Toast
      open={item.isOpen}
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose(item.id);
      }}
      type={isDanger ? "foreground" : "background"}
      duration={isDanger ? Infinity : AUTO_CLOSE_MS}
      data-tone={item.tone}
      onEscapeKeyDown={keepUnlessFocusInside}
    >
      <span className={"flex h-5 shrink-0 items-center " + TONES[item.tone].ink}>
        <Icon name={TONES[item.tone].icon} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <ToastTitle>{item.title}</ToastTitle>
        {item.description === undefined ? null : <ToastDescription>{item.description}</ToastDescription>}
      </div>
      <ToastClose label={t("toast.dismiss")} />
    </Toast>
  );
}

/** One toast host for the signed-in console: context for useToast plus the Radix provider and viewport (F8 jumps to it). */
export function ToastHost({ children }: { readonly children: ReactNode }): ReactElement {
  const { t } = useTranslation();
  const [store] = useState(() => new ToastStore());
  const items = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  return (
    <ToastContext.Provider value={store}>
      <ToastProvider label={t("toast.label")}>
        {children}
        {items.map((item) => (
          <ToastCard key={item.id} item={item} onClose={store.dismiss} />
        ))}
        <ToastViewport label={t("toast.region")} />
      </ToastProvider>
    </ToastContext.Provider>
  );
}
