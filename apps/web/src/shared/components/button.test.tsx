// @vitest-environment jsdom
import { Button } from "@agentlab/ui/components/button";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

afterEach(cleanup);

const LABEL = "Guardando…";

describe("022 FR-012 aria-disabled button", () => {
  it("022 AC-09 an aria-disabled button is dimmed but stays focusable", () => {
    render(<Button aria-disabled="true">{LABEL}</Button>);
    const button = screen.getByRole("button", { name: LABEL });
    expect(button.className).toContain("aria-disabled:opacity-50");
    expect(button.className).not.toContain("aria-disabled:pointer-events-none");
    expect(button).not.toHaveProperty("disabled", true);
    button.focus();
    expect(document.activeElement).toBe(button);
  });
});
