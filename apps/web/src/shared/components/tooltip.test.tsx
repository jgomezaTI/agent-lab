// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "i18next";
import { Tooltip } from "./tooltip";

const TEST_KEY = "vault.actions.test";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Tooltip (026 AC-20)", () => {
  it("026 AC-20 opens immediately on focus, portals to document.body, and closes on Escape without moving focus", () => {
    const label = i18n.t(TEST_KEY);
    render(
      <Tooltip label={label}>
        <button type="button" aria-label={i18n.t(TEST_KEY)} />
      </Tooltip>,
    );
    const btn = screen.getByRole("button", { name: label });
    btn.focus();
    fireEvent.focus(btn);
    const tip = screen.getByRole("tooltip");
    expect(tip.textContent).toBe(label);
    expect(tip.parentElement).toBe(document.body);
    expect(btn.getAttribute("aria-describedby")).toBe(tip.id);

    const dialogEscape = vi.fn();
    document.addEventListener("keydown", dialogEscape);
    try {
      fireEvent.keyDown(btn, { key: "Escape", bubbles: true });
      expect(dialogEscape).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener("keydown", dialogEscape);
    }
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(document.activeElement).toBe(btn);
  });

  it("026 AC-20 opens after ~400ms on hover and hides on mouseleave", () => {
    vi.useFakeTimers();
    const label = i18n.t("vault.actions.rotate");
    render(
      <Tooltip label={label}>
        <button type="button" aria-label={i18n.t(TEST_KEY)} />
      </Tooltip>,
    );
    const wrap = screen.getByRole("button").parentElement;
    expect(wrap).not.toBeNull();
    if (wrap === null) return;
    fireEvent.mouseEnter(wrap);
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() => { vi.advanceTimersByTime(400); });
    expect(screen.getByRole("tooltip").textContent).toBe(label);
    fireEvent.mouseLeave(wrap);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
