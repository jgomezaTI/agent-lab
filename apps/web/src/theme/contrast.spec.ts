import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrast, readPairs, readTokens } from "./contrast";

const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");
const plan = readFileSync(new URL("../../../../specs/018-linear-style-design-tokens-and-shell/plan.md", import.meta.url), "utf8");
const pairs = readPairs(plan);

describe("018 AC-01 token contrast", () => {
  it("018 AC-01 reads the 48 pairs declared in plan.md", () => {
    expect(pairs).toHaveLength(48);
  });

  for (const selector of [":root", ".dark"] as const) {
    it(`018 AC-01 every declared pair passes in ${selector}`, () => {
      const tokens = readTokens(css, selector);
      const failures = pairs.flatMap((pair) => {
        const fg = tokens.get(pair.fg);
        const bg = tokens.get(pair.bg);
        if (!fg || !bg) return [`${pair.id} missing token`];
        const ratio = contrast(fg, bg);
        return ratio + 0.005 >= pair.min ? [] : [`${pair.id} ${pair.fg}/${pair.bg} ${ratio.toFixed(2)}`];
      });
      expect(failures).toEqual([]);
    });
  }

  it("018 AC-01 black on white is 21:1 and equal colors are 1:1", () => {
    expect(contrast([1, 0, 0], [0, 0, 0])).toBeCloseTo(21, 1);
    expect(contrast([0.5, 0.1, 200], [0.5, 0.1, 200])).toBeCloseTo(1, 5);
  });
});
