// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EmptyState } from "./empty-state";

const TITLE = "Sin secretos";
const MESSAGE = "No hay secretos registrados.";
const ACTION = "Nuevo secreto";

afterEach(cleanup);

describe("020 AC-04 empty state", () => {
  it("020 AC-04 shows title, sentence and the action, on a neutral tile without border", () => {
    const { container } = render(<EmptyState title={TITLE} message={MESSAGE} action={<button type="button">{ACTION}</button>} />);
    expect(screen.getByText(TITLE)).toBeTruthy();
    expect(screen.getByText(MESSAGE)).toBeTruthy();
    expect(screen.getByRole("button", { name: ACTION })).toBeTruthy();
    const root = container.firstElementChild;
    expect(root?.className).toContain("bg-muted");
    expect(root?.className).not.toMatch(/\bborder/u);
  });

  it("020 AC-04 the glyph is hidden from assistive technology and changes with the variant", () => {
    const empty = render(<EmptyState title={TITLE} message={MESSAGE} />);
    const emptyPath = empty.container.querySelector("path")?.getAttribute("d");
    cleanup();
    const filtered = render(<EmptyState title={TITLE} message={MESSAGE} variant="filtered" />);
    expect(filtered.container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(filtered.container.querySelector("path")?.getAttribute("d")).not.toBe(emptyPath);
  });
});
