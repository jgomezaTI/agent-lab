import { Button } from "@agentlab/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@agentlab/ui/components/dialog";
import { useRef, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Icon, type IconName } from "../../icons";
import { CopyCode } from "./problem-message";

type ActionResultTone = "error" | "success" | "info";

export interface ActionResultPrimaryAction {
  readonly label: string;
  readonly onSelect: () => void;
}

export interface ActionResultDialogProps {
  readonly isOpen: boolean;
  readonly tone: ActionResultTone;
  readonly title: string;
  readonly description: string;
  readonly technicalCode?: string | null;
  readonly correlationId?: string | null;
  readonly primaryAction?: ActionResultPrimaryAction | null;
  readonly onClose: () => void;
  readonly returnFocusTo: HTMLElement | null;
}

const TONE_ICON: Readonly<Record<ActionResultTone, { readonly name: IconName; readonly className: string }>> = {
  error: { name: "alert", className: "text-danger" },
  success: { name: "check", className: "text-success" },
  info: { name: "info", className: "text-foreground" },
};

/**
 * Dedicated alert dialog for row-action results and errors outside table cells (spec 026 FR-042..044).
 * Preserves 40 px table rows, shows technical code + correlationId discreetly, and returns focus to the triggering icon.
 */
function ActionResultHeader({ tone, title, description }: { readonly tone: ActionResultTone; readonly title: string; readonly description: string }): ReactElement {
  const icon = TONE_ICON[tone];
  return (
    <DialogHeader className="space-y-3 text-left">
          <div className="flex items-start gap-3 pr-8">
            <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
              <Icon name={icon.name} className={icon.className} />
            </span>
            <div className="min-w-0 space-y-1">
              <DialogTitle className="break-all text-base font-semibold leading-6">{title}</DialogTitle>
              <DialogDescription className="text-[13px] leading-5 text-muted-foreground">{description}</DialogDescription>
            </div>
          </div>
        </DialogHeader>
  );
}

function TechnicalDetails({
  technicalCode,
  correlationId,
}: {
  readonly technicalCode: string | null | undefined;
  readonly correlationId: string | null | undefined;
}): ReactElement | null {
  const { t } = useTranslation();
  const hasCode = technicalCode !== undefined && technicalCode !== null && technicalCode !== "";
  const hasCorrelation = correlationId !== undefined && correlationId !== null && correlationId !== "";
  if (!hasCode && !hasCorrelation) return null;
  return (
    <div className="mt-3 flex flex-col gap-1 rounded-md border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
      {hasCode ? (
        <p className="flex items-center justify-between gap-2">
          <span>
            {t("actionResult.detail")} <code className="font-mono text-foreground">{technicalCode}</code>
          </span>
          <CopyCode code={technicalCode} />
        </p>
      ) : null}
      {hasCorrelation ? (
        <p className="flex items-center justify-between gap-2">
          <span>
            {t("problem.code")} <code className="font-mono text-foreground">{correlationId}</code>
          </span>
          <CopyCode code={correlationId} />
        </p>
      ) : null}
    </div>
  );
}

export function ActionResultDialog({
  isOpen,
  tone,
  title,
  description,
  technicalCode = null,
  correlationId = null,
  primaryAction = null,
  onClose,
  returnFocusTo,
}: ActionResultDialogProps): ReactElement {
  const { t } = useTranslation();
  const closeRef = useRef<HTMLButtonElement>(null);
  const skipReturnFocusRef = useRef(false);
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(isNextOpen) => { if (!isNextOpen) onClose(); }}
    >
      <DialogContent
        role="alertdialog"
        size="confirm"
        closeLabel={t("actionResult.close")}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          closeRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (skipReturnFocusRef.current) {
            skipReturnFocusRef.current = false;
            event.preventDefault();
            return;
          }
          if (returnFocusTo === null || !returnFocusTo.isConnected) return;
          event.preventDefault();
          returnFocusTo.focus();
        }}
      >
        <ActionResultHeader tone={tone} title={title} description={description} />
        <TechnicalDetails technicalCode={technicalCode} correlationId={correlationId} />
        <DialogFooter className="gap-2">
          {primaryAction !== null ? (
            <Button
              type="button"
              onClick={() => {
                skipReturnFocusRef.current = true;
                primaryAction.onSelect();
              }}
            >
              {primaryAction.label}
            </Button>
          ) : null}
          <Button ref={closeRef} type="button" variant={primaryAction !== null ? "outline" : "default"} onClick={onClose}>
            {t("actionResult.close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
