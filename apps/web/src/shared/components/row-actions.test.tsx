// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithSession } from "../testing/render";
import { RowActions } from "./row-actions";

const NAME = "enaex-github";

afterEach(cleanup);

describe("019 AC-05 026 AC-18 row actions (direct icon buttons, DV-2)", () => {
  it("019 AC-05 026 AC-18 lists allowed actions as direct icon buttons with destructive ones last and no ... menu", async () => {
    renderWithSession(
      <RowActions
        name={NAME}
        actions={[
          { id: "revoke", label: "Revocar", icon: "ban", onSelect: vi.fn(), isDestructive: true },
          { id: "test", label: "Probar", icon: "plug-zap", onSelect: vi.fn() },
        ]}
      />,
    );
    const group = await screen.findByRole("group", { name: `Acciones para ${NAME}` });
    expect(group).toBeTruthy();
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([`Probar ${NAME}`, `Revocar ${NAME}`]);
    expect(buttons[0]?.className).toContain("size-8");
    expect(buttons[1]?.className).toContain("hover:text-danger");
  });

  it("019 AC-05 020 AC-13 026 AC-21 clicking an icon button runs it and passes that button element for focus return", async () => {
    const onSelect = vi.fn();
    renderWithSession(<RowActions name={NAME} actions={[{ id: "test", label: "Probar", icon: "plug-zap", onSelect }]} />);
    const button = await screen.findByRole("button", { name: `Probar ${NAME}` });
    fireEvent.click(button);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]?.[0]).toBe(button);
  });

  it("026 AC-22 pending action shows loader, sets aria-busy/aria-disabled and blocks duplicate clicks", async () => {
    const onSelect = vi.fn();
    renderWithSession(
      <RowActions name={NAME} actions={[{ id: "test", label: "Probar", icon: "plug-zap", isPending: true, onSelect }]} />,
    );
    const button = await screen.findByRole("button", { name: `Probar ${NAME}` });
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("019 AC-05 026 AC-18 a row without allowed actions renders nothing", () => {
    const { container } = renderWithSession(<RowActions name={NAME} actions={[]} />);
    expect(container.querySelector("button")).toBeNull();
    expect(container.querySelector("[role='group']")).toBeNull();
  });
});
