import { Button } from "@agentlab/ui/components/button";
import { useRef, type ReactElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNarrowFocus } from "../hooks/use-narrow-focus";
import { useRowFocusReturn } from "../hooks/use-row-focus-return";

export interface MasterDetailProps {
  /** Accessible name of the detail panel. */
  readonly label: string;
  readonly list: ReactNode;
  /** The selected item's detail, or null when nothing is selected. */
  readonly detail: ReactNode;
  readonly onClose: () => void;
}

/**
 * List with a side panel (spec 019 D-6, FR-012). At >= 1024 px both columns show; below that the
 * detail takes the whole view with "Volver a la lista". Closing sends focus back to the opened row.
 * The detail is the level-2 surface (spec 021 FR-003): it floats over the list, so it is the only frame around its content.
 */
export function MasterDetail({ label, list, detail, onClose }: MasterDetailProps): ReactElement {
  const { t } = useTranslation();
  const listRef = useRef<HTMLDivElement>(null);
  const isOpen = detail !== null;
  const remember = useRowFocusReturn(listRef, isOpen);
  const detailRef = useRef<HTMLElement>(null);
  useNarrowFocus(detailRef, isOpen);
  const close = (): void => {
    remember();
    onClose();
  };
  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
      <div ref={listRef} className={isOpen ? "hidden min-w-0 lg:flex lg:w-90 lg:shrink-0 lg:flex-col xl:w-120" : "flex min-w-0 flex-1 flex-col"}>
        {list}
      </div>
      <p className="sr-only" aria-live="polite">
        {isOpen ? t("masterDetail.opened") : ""}
      </p>
      {isOpen ? (
        <section ref={detailRef} tabIndex={-1} aria-label={label} className="outline-none flex min-w-0 flex-1 flex-col gap-2 rounded-lg bg-card p-4 shadow-popover lg:sticky lg:top-0 lg:max-h-screen lg:overflow-y-auto">
          <div className="flex justify-end">
            <Button type="button" variant="ghost" size="sm" className="lg:hidden" onClick={close}>
              {t("masterDetail.back")}
            </Button>
            <Button type="button" variant="outline" size="sm" className="hidden lg:inline-flex" onClick={close}>
              {t("masterDetail.close")}
            </Button>
          </div>
          {detail}
        </section>
      ) : null}
    </div>
  );
}
