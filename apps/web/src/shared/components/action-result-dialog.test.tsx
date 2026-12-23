// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../i18n";
import i18n from "i18next";
import { ActionResultDialog } from "./action-result-dialog";

afterEach(cleanup);

const TITLE = "No se pudo escanear https://github.com/org/private.git";
const DESCRIPTION = "El repositorio parece privado y no tiene un secreto asignado.";

describe("ActionResultDialog (026 AC-23, AC-24, AC-26)", () => {
  it("026 AC-23 026 AC-24 026 AC-26 renders alertdialog with technical detail, primary action and closes cleanly", () => {
    const onClose = vi.fn();
    const onAssign = vi.fn();
    const assignLabel = i18n.t("actionResult.assignSecret");
    render(
      <ActionResultDialog
        isOpen
        tone="error"
        title={TITLE}
        description={DESCRIPTION}
        technicalCode="repo_auth_required"
        correlationId="corr-123"
        primaryAction={{ label: assignLabel, onSelect: onAssign }}
        onClose={onClose}
        returnFocusTo={null}
      />,
    );
    const dialog = screen.getByRole("alertdialog");
    expect(screen.getByText(TITLE).className).toContain("break-all");
    expect(dialog.textContent).toContain("repo_auth_required");
    expect(dialog.textContent).toContain("corr-123");
    fireEvent.click(screen.getByRole("button", { name: assignLabel }));
    expect(onAssign).toHaveBeenCalledTimes(1);
    const closeButtons = screen.getAllByRole("button", { name: i18n.t("actionResult.close") });
    const footerClose = closeButtons.find((button) => button.textContent === i18n.t("actionResult.close"));
    expect(footerClose).toBeDefined();
    if (footerClose !== undefined) fireEvent.click(footerClose);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
