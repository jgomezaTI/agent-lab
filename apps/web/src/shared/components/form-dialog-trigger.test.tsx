// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FormDialogTrigger } from "./form-dialog-trigger";

const LABEL = "Nuevo cliente";

afterEach(cleanup);

describe("022 FR-015 form dialog trigger", () => {
  it("022 AC-12 has aria-haspopup=dialog, no aria-expanded or aria-controls, and opens with itself as trigger", () => {
    const open = vi.fn();
    render(<FormDialogTrigger dialog={{ open }}>{LABEL}</FormDialogTrigger>);
    const button = screen.getByRole("button", { name: LABEL });
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");
    expect(button.hasAttribute("aria-expanded")).toBe(false);
    expect(button.hasAttribute("aria-controls")).toBe(false);
    expect(button.hasAttribute("data-form-dialog-fallback")).toBe(false);
    fireEvent.click(button);
    expect(open).toHaveBeenCalledWith(button);
  });

  it("022 AC-05 the header trigger can be marked as the focus fallback and keeps its variant", () => {
    render(<FormDialogTrigger dialog={{ open: vi.fn() }} isFallback variant="outline">{LABEL}</FormDialogTrigger>);
    const button = screen.getByRole("button", { name: LABEL });
    expect(button.hasAttribute("data-form-dialog-fallback")).toBe(true);
    expect(button.className).toContain("border-input");
  });
});
