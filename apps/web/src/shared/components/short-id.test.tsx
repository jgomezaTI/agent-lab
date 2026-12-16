// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ShortId, shortId } from "./short-id";

const UUID = "7d0e6c1a-2222-4222-8222-222222222222";

afterEach(cleanup);

describe("020 AC-10 short identifiers", () => {
  it("020 AC-10 keeps 12 characters plus an ellipsis and leaves short values alone", () => {
    expect(shortId(UUID)).toBe("7d0e6c1a-222…");
    expect(shortId("abc")).toBe("abc");
  });

  it("020 AC-10 renders monospace 13 px text with the full value as title", () => {
    render(<ShortId value={UUID} />);
    const code = screen.getByTitle(UUID);
    expect(code.tagName).toBe("CODE");
    expect(code.className).toContain("font-mono text-[13px]");
    expect(code.textContent).toBe("7d0e6c1a-222…");
  });
});
