// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { focusReturnTarget, useFormDialog } from "./use-form-dialog";

const ID = "customer";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function setup(): { readonly current: ReturnType<typeof useFormDialog> } {
  return renderHook(() => useFormDialog(ID)).result;
}

describe("022 FR-002 useFormDialog", () => {
  it("022 AC-01 starts closed, opens and closes", () => {
    const result = setup();
    expect(result.current.isOpen).toBe(false);
    act(() => { result.current.open(null); });
    expect(result.current.isOpen).toBe(true);
    expect(result.current.refs.isOpen.current).toBe(true);
    act(() => { result.current.close(); });
    expect(result.current.isOpen).toBe(false);
  });

  it("022 AC-06 requestClose on a clean form closes at once", () => {
    const result = setup();
    act(() => { result.current.open(null); });
    act(() => { result.current.requestClose(); });
    expect(result.current.isOpen).toBe(false);
    expect(result.current.isDiscardOpen).toBe(false);
  });

  it("022 AC-07 requestClose on a dirty form opens the discard state; keepEditing closes only that", () => {
    const result = setup();
    act(() => { result.current.open(null); });
    act(() => { result.current.setDirty(true); });
    act(() => { result.current.requestClose(); });
    expect(result.current.isOpen).toBe(true);
    expect(result.current.isDiscardOpen).toBe(true);
    act(() => { result.current.keepEditing(); });
    expect(result.current.isDiscardOpen).toBe(false);
    expect(result.current.isOpen).toBe(true);
  });

  it("022 AC-09 requestClose does nothing while busy", () => {
    const result = setup();
    act(() => { result.current.open(null); });
    act(() => {
      result.current.setDirty(true);
      result.current.setBusy(true);
    });
    act(() => { result.current.requestClose(); });
    expect(result.current.isOpen).toBe(true);
    expect(result.current.isDiscardOpen).toBe(false);
  });

  it("022 AC-07 reopening starts clean", () => {
    const result = setup();
    act(() => { result.current.open(null); });
    act(() => { result.current.setDirty(true); });
    act(() => { result.current.close(); });
    act(() => { result.current.open(null); });
    expect(result.current.isDirty).toBe(false);
  });
});

describe("022 FR-009 focus return chain", () => {
  it("022 AC-05 returns focus to a connected trigger", () => {
    const result = setup();
    const trigger = document.createElement("button");
    document.body.append(trigger);
    act(() => { result.current.open(trigger); });
    act(() => { result.current.close(); });
    result.current.returnFocus();
    expect(document.activeElement).toBe(trigger);
  });

  it("022 AC-05 falls back to the view's fallback trigger when the trigger was removed", () => {
    const trigger = document.createElement("button");
    const fallback = document.createElement("button");
    fallback.setAttribute("data-form-dialog-fallback", "");
    document.body.append(fallback);
    expect(focusReturnTarget(trigger)).toBe(fallback);
  });

  it("022 AC-05 falls back to the h1, made focusable, when nothing else exists", () => {
    const heading = document.createElement("h1");
    document.body.append(heading);
    const target = focusReturnTarget(null);
    expect(target).toBe(heading);
    expect(heading.getAttribute("tabindex")).toBe("-1");
  });

  it("025 AC-04 skips restoring focus to the old trigger when another modal dialog is open (handoff guard)", () => {
    const result = setup();
    const trigger = document.createElement("button");
    const nextDialog = document.createElement("div");
    nextDialog.setAttribute("role", "dialog");
    nextDialog.setAttribute("aria-modal", "true");
    const nextInput = document.createElement("input");
    nextDialog.append(nextInput);
    document.body.append(trigger, nextDialog);
    nextInput.focus();

    act(() => { result.current.open(trigger); });
    act(() => { result.current.close(); });
    result.current.returnFocus();
    expect(document.activeElement).toBe(nextInput);

    nextDialog.remove();
    result.current.returnFocus();
    expect(document.activeElement).toBe(trigger);
  });
});
