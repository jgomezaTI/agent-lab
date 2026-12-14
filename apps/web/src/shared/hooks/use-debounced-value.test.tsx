// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDebouncedValue } from "./use-debounced-value";

const DELAY = 300;

afterEach(() => { vi.useRealTimers(); });

describe("019 AC-03 debounced search", () => {
  it("019 AC-03 keeps the last value until it stops changing for 300 ms", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ value }: { value: string }) => useDebouncedValue(value, DELAY), { initialProps: { value: "" } });
    rerender({ value: "en" });
    rerender({ value: "ena" });
    act(() => { vi.advanceTimersByTime(DELAY - 1); });
    expect(result.current).toBe("");
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current).toBe("ena");
  });
});
