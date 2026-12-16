// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Sparkline, sparklinePoints } from "./sparkline";

afterEach(cleanup);

describe("021 AC-11 sparkline", () => {
  it("021 AC-11 draws one 96×24 muted currentColor polyline with seven points, no fill and no axes, hidden from assistive technology", () => {
    const { container } = render(<Sparkline series={[0, 1, 2, 0, 3, 1, 2]} />);
    const svg = container.querySelector("svg");
    expect([svg?.getAttribute("width"), svg?.getAttribute("height"), svg?.getAttribute("aria-hidden")]).toEqual(["96", "24", "true"]);
    expect(svg?.getAttribute("class")?.split(" ")).toEqual(expect.arrayContaining(["text-muted-foreground", "hidden", "sm:block"]));
    expect(container.querySelectorAll("path, rect, circle, line, text")).toHaveLength(0);
  });

  it("021 AC-11 the single polyline has no fill, a 1.5 currentColor stroke and seven points", () => {
    const { container } = render(<Sparkline series={[0, 1, 2, 0, 3, 1, 2]} />);
    const lines = container.querySelectorAll("polyline");
    expect(lines).toHaveLength(1);
    const line = lines[0];
    expect([line?.getAttribute("fill"), line?.getAttribute("stroke"), line?.getAttribute("stroke-width")]).toEqual(["none", "currentColor", "1.5"]);
    expect(line?.getAttribute("points")?.split(" ")).toHaveLength(7);
  });

  it("021 AC-11 seven zeros give a flat line and the peak touches the top padding", () => {
    expect(new Set(sparklinePoints([0, 0, 0, 0, 0, 0, 0]).split(" ").map((point) => point.split(",")[1]))).toEqual(new Set(["22"]));
    const points = sparklinePoints([0, 0, 0, 0, 0, 0, 4]).split(" ");
    expect(points[0]).toBe("0,22");
    expect(points[6]).toBe("96,2");
  });
});
