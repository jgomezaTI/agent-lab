import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// WCAG contrast for the oklch tokens of index.css. Pure functions, no DOM.
type TokenMap = ReadonlyMap<string, readonly [number, number, number]>;

const OKLCH = /--([a-z-]+):\s*oklch\(([^)]*)\)/g;

function parseTriplet(value: string): readonly [number, number, number] | null {
  const [lightness, chroma, hue, extra] = (value.split("/")[0] ?? "").trim().split(/\s+/).map(Number);
  if (lightness === undefined || chroma === undefined || hue === undefined || extra !== undefined) return null;
  return [lightness, chroma, hue];
}

function readTokens(css: string, selector: ":root" | ".dark"): TokenMap {
  const start = css.indexOf(`\n${selector} {`);
  if (start < 0) return new Map();
  const block = css.slice(start, css.indexOf("}", start));
  const tokens = new Map<string, readonly [number, number, number]>();
  for (const match of block.matchAll(OKLCH)) {
    const parsed = parseTriplet(match[2] ?? "");
    if (parsed !== null && match[1] !== undefined) tokens.set(match[1], parsed);
  }
  return tokens;
}

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function luminance([lightness, chroma, hue]: readonly [number, number, number]): number {
  const radians = (hue * Math.PI) / 180;
  const a = chroma * Math.cos(radians);
  const b = chroma * Math.sin(radians);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const red = clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const green = clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const blue = clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: readonly [number, number, number], second: readonly [number, number, number]): number {
  const [high, low] = [luminance(first), luminance(second)].sort((x, y) => y - x);
  return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
}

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
