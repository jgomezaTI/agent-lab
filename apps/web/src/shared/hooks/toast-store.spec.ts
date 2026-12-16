import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_OPEN_TOASTS, REMOVE_DELAY_MS, ToastStore } from "./toast-store";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("021 AC-16 toast store", () => {
  it("021 AC-16 a fourth toast closes the oldest so at most three stay open", () => {
    const store = new ToastStore();
    for (const title of ["uno", "dos", "tres", "cuatro"]) store.push({ tone: "success", title });
    const open = store.snapshot().filter((item) => item.isOpen);
    expect(open).toHaveLength(MAX_OPEN_TOASTS);
    expect(open.map((item) => item.title)).toEqual(["dos", "tres", "cuatro"]);
  });

  it("021 AC-16 a dismissed toast closes at once and leaves the list after the exit delay; listeners hear both", () => {
    const store = new ToastStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    const id = store.push({ tone: "danger", title: "Error", description: "Detalle" });
    store.dismiss(id);
    expect(store.snapshot()[0]?.isOpen).toBe(false);
    vi.advanceTimersByTime(REMOVE_DELAY_MS);
    expect(store.snapshot()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(3);
    unsubscribe();
    store.push({ tone: "info", title: "Info" });
    expect(listener).toHaveBeenCalledTimes(3);
  });
});
