// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EmptyState } from "./empty-state";

const TITLE = "Aún no hay secretos";
const DESCRIPTION = "Los secretos que registres aparecerán aquí.";
const ACTION = "Nuevo secreto";

afterEach(cleanup);

describe("020 AC-07 empty state", () => {
  it("020 AC-07 shows title, sentence and the action on a muted panel with no border and 48 px of vertical padding", () => {
    const { container } = render(<EmptyState title={TITLE} description={DESCRIPTION} action={<button type="button">{ACTION}</button>} />);
    expect(screen.getByText(TITLE)).toBeTruthy();
    expect(screen.getByText(DESCRIPTION)).toBeTruthy();
    expect(screen.getByRole("button", { name: ACTION })).toBeTruthy();
    const root = container.firstElementChild;
    expect(root?.className).toContain("bg-muted/50");
    expect(root?.className).toContain("py-12");
    expect(root?.className).not.toMatch(/\bborder/u);
    expect(root?.className).not.toMatch(/dashed/u);
  });

  it("020 AC-07 the plain surface drops the background and keeps 32 px of padding", () => {
    const { container } = render(<EmptyState title={TITLE} description={DESCRIPTION} surface="plain" />);
    expect(container.firstElementChild?.className).not.toContain("bg-muted");
    expect(container.firstElementChild?.className).toContain("py-8");
  });

  it("020 AC-07 021 AC-08 holds exactly one 16 px icon hidden from assistive technology in a 32 px borderless card pill, and no image", () => {
    const { container } = render(<EmptyState title={TITLE} description={DESCRIPTION} />);
    const icons = container.querySelectorAll("svg");
    expect(icons).toHaveLength(1);
    expect(icons[0]?.getAttribute("aria-hidden")).toBe("true");
    expect(icons[0]?.getAttribute("width")).toBe("16");
    expect(icons[0]?.getAttribute("height")).toBe("16");
    expect(container.querySelector("img")).toBeNull();
  });

  it("021 AC-08 the icon sits in a 32 px borderless card pill above the title", () => {
    const { container } = render(<EmptyState title={TITLE} description={DESCRIPTION} />);
    const pill = container.querySelector("[data-empty-icon]");
    expect(pill?.getAttribute("aria-hidden")).toBe("true");
    for (const token of ["size-8", "rounded-lg", "bg-card", "shadow-card", "text-muted-foreground"]) expect(pill?.className).toContain(token);
    expect(pill?.className).not.toMatch(/\bborder/u);
    expect(pill?.nextElementSibling?.textContent).toContain(TITLE);
  });

  it("020 AC-07 the title is 14 px semibold and the sentence is 14 px muted, both capped at 52 characters", () => {
    const { container } = render(<EmptyState title={TITLE} description={DESCRIPTION} />);
    expect(screen.getByText(TITLE).className).toContain("text-sm font-semibold");
    expect(screen.getByText(DESCRIPTION).className).toContain("text-muted-foreground");
    expect(container.innerHTML).toContain("max-w-[52ch]");
  });
});
