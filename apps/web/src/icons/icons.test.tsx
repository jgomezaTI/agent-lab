// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Icon, ICON_NAMES } from "./index.ts";

describe("central icon module (spec 021)", () => {
  afterEach(cleanup);

  it("021 AC-07 022 B1 exposes the twenty approved icon names plus the saving spinner", () => {
    expect(ICON_NAMES).toHaveLength(21);
  });

  it.each(ICON_NAMES)("021 AC-07 renders %s as a 16 px, 1.5 stroke, decorative currentColor svg", (name) => {
    const { container } = render(<Icon name={name} />);
    const svg = container.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("width")).toBe("16");
    expect(svg?.getAttribute("height")).toBe("16");
    expect(svg?.getAttribute("stroke-width")).toBe("1.5");
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    expect(svg?.getAttribute("focusable")).toBe("false");
    expect(svg?.getAttribute("stroke")).toBe("currentColor");
    expect(svg?.outerHTML.replace(/xmlns="[^"]*"/u, "")).not.toMatch(/#[0-9a-f]{3,6}|rgb\(|oklch\(|https?:/i);
  });

  it("021 AC-07 accepts another size for the same glyph", () => {
    const { container } = render(<Icon name="inbox" size={20} />);
    expect(container.querySelector("svg")?.getAttribute("width")).toBe("20");
  });
});

