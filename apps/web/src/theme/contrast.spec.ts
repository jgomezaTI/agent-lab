import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { contrast, readTokens } from "./contrast-math";

// WCAG contrast for the oklch tokens of index.css; the math lives in contrast-math.ts (shared with spec 021).

interface ContrastPair {
  readonly id: string;
  readonly fg: string;
  readonly bg: string;
  readonly min: number;
}

const PAIR_ROW = /^\| (P\d{2}) \| `([a-z-]+)` on `([a-z-]+)` \| (text|indicator) [\d.]+ \|/gm;

function readPairs(plan: string): readonly ContrastPair[] {
  return [...plan.matchAll(PAIR_ROW)].map((match) => ({
    id: match[1] ?? "",
    fg: match[2] ?? "",
    bg: match[3] ?? "",
    min: match[4] === "text" ? 4.5 : 3,
  }));
}

const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");
const plan = readFileSync(new URL("../../../../specs/018-linear-style-design-tokens-and-shell/plan.md", import.meta.url), "utf8");
const pairs = readPairs(plan);

describe("018 AC-01 token contrast", () => {
  it("018 AC-01 reads the 51 pairs declared in plan.md", () => {
    expect(pairs).toHaveLength(51);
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
