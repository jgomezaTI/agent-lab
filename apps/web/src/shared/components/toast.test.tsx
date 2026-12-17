// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../i18n";
import { useToast } from "../hooks/use-toast";
import { ToastHost } from "./toast";

const SAVED = "Cliente creado";
const FAILED = "No se pudo guardar";
const RAISE_SUCCESS = "raise success";
const RAISE_DANGER = "raise danger";

function Raiser(): ReactElement {
  const toast = useToast();
  return (
    <>
      <button type="button" onClick={() => { toast.success(SAVED); }}>{RAISE_SUCCESS}</button>
      <button type="button" onClick={() => { toast.danger(FAILED, "500"); }}>{RAISE_DANGER}</button>
    </>
  );
}

function renderHost(): void {
  render(
    <ToastHost>
      <Raiser />
    </ToastHost>,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("021 AC-16 toast host", () => {
  it("021 AC-16 a success toast shows title, tone icon and a labelled close button, and closes after 5 s", () => {
    renderHost();
    fireEvent.click(screen.getByRole("button", { name: RAISE_SUCCESS }));
    const toast = screen.getByText(SAVED).closest("li");
    expect(toast?.getAttribute("data-tone")).toBe("success");
    expect(toast?.className).toContain("shadow-popover");
    expect(toast?.querySelector("svg")?.parentElement?.className).toContain("text-success-ink");
    expect(screen.getByRole("button", { name: "Cerrar aviso" }).className).toContain("size-8");
    act(() => {
      vi.advanceTimersByTime(5100);
    });
    expect(screen.queryByText(SAVED, { selector: "li *" })).toBeNull();
  });

  it("021 AC-16 a danger toast stays open until closed", () => {
    renderHost();
    fireEvent.click(screen.getByRole("button", { name: RAISE_DANGER }));
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText(FAILED).closest("li")?.getAttribute("data-tone")).toBe("danger");
  });

  it("021 AC-16 hovering or focusing the viewport pauses the timer", () => {
    renderHost();
    fireEvent.click(screen.getByRole("button", { name: RAISE_SUCCESS }));
    const viewport = screen.getByText(SAVED).closest("ol");
    if (viewport === null) throw new Error("no viewport");
    fireEvent.pointerMove(viewport);
    act(() => {
      vi.advanceTimersByTime(8000);
    });
    expect(screen.getByText(SAVED, { selector: "li *" })).toBeTruthy();
    fireEvent.pointerLeave(viewport);
    fireEvent.focus(viewport);
    fireEvent.focusIn(viewport);
    act(() => {
      vi.advanceTimersByTime(8000);
    });
    expect(screen.getByText(SAVED, { selector: "li *" })).toBeTruthy();
  });

  it("021 AC-16 021 AC-18 a fourth toast leaves three, and the entry slide is motion-safe only", () => {
    renderHost();
    for (let index = 0; index < 4; index += 1) fireEvent.click(screen.getByRole("button", { name: RAISE_DANGER }));
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    const toasts = screen.getAllByText(FAILED, { selector: "li *" });
    expect(toasts).toHaveLength(3);
    const classes = toasts[0]?.closest("li")?.className.split(" ") ?? [];
    expect(classes.filter((name) => /slide|translate/u.test(name) && !name.startsWith("motion-safe:"))).toEqual([]);
  });

  it("021 AC-16 useToast outside the host is a silent no-op", () => {
    render(<Raiser />);
    fireEvent.click(screen.getByRole("button", { name: RAISE_SUCCESS }));
    expect(screen.queryByText(SAVED)).toBeNull();
  });
});

describe("021 AC-18 toast Escape", () => {
  it("021 AC-18 022 Escape with focus outside the toast leaves it open; Escape inside the toast closes it", () => {
    renderHost();
    const raise = screen.getByRole("button", { name: RAISE_SUCCESS });
    fireEvent.click(raise);
    act(() => { vi.advanceTimersByTime(10); });
    raise.focus();
    fireEvent.keyDown(raise, { key: "Escape" });
    act(() => { vi.advanceTimersByTime(10); });
    expect(screen.getByText(SAVED, { selector: "li *" })).toBeTruthy();
    const close = screen.getByRole("button", { name: "Cerrar aviso" });
    close.focus();
    fireEvent.keyDown(close, { key: "Escape" });
    act(() => { vi.advanceTimersByTime(500); });
    expect(screen.queryByText(SAVED, { selector: "li *" })).toBeNull();
  });
});
