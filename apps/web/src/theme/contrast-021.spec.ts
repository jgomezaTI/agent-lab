import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { contrast, readTokens, type TokenMap, type Triplet } from "./contrast-math";

// Spec 021 FR-001/FR-009: layered surfaces and the new contrast pairs, read from index.css.
const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");
const light = readTokens(css, ":root");
const dark = readTokens(css, ".dark");
const EPSILON = 1e-9;

type Theme = "light" | "dark";
const THEMES: Readonly<Record<Theme, TokenMap>> = { light, dark };

/** A token of the theme, falling back to :root for theme-independent scales (brand, avatar). */
function token(theme: Theme, name: string): Triplet {
  const value = THEMES[theme].get(name) ?? light.get(name);
  if (!value) throw new Error("missing token --" + name + " (" + theme + ")");
  return value;
}

function lightness(theme: Theme, name: string): number {
  return token(theme, name)[0];
}

interface Pair {
  readonly fg: string;
  readonly bg: string;
  readonly min: number;
  readonly themes: readonly Theme[];
}

const BOTH: readonly Theme[] = ["light", "dark"];
const MUTED = "muted-foreground";

// FR-009 pairs (text 4.5, shapes/focus/control borders 3).
const TONES = ["success", "pending", "danger", "info", "neutral", "merged"] as const;

// FR-007: ink on its soft tint is text (4.5), the dot on the soft tint is a shape (3).
const TONE_PAIRS: readonly Pair[] = TONES.flatMap((tone) => [
  { fg: tone + "-ink", bg: tone + "-soft", min: 4.5, themes: BOTH },
  { fg: tone, bg: tone + "-soft", min: 3, themes: BOTH },
]);

const PAIRS: readonly Pair[] = [
  { fg: "foreground", bg: "background", min: 4.5, themes: BOTH },
  { fg: MUTED, bg: "card", min: 4.5, themes: BOTH },
  { fg: MUTED, bg: "background", min: 4.5, themes: BOTH },
  { fg: MUTED, bg: "sidebar", min: 4.5, themes: BOTH },
  { fg: MUTED, bg: "popover", min: 4.5, themes: BOTH },
  { fg: MUTED, bg: "accent", min: 4.5, themes: BOTH },
  { fg: "input", bg: "card", min: 3, themes: BOTH },
  { fg: MUTED, bg: "selected", min: 4.5, themes: BOTH },
  { fg: "selected-foreground", bg: "selected", min: 4.5, themes: BOTH },
  { fg: "primary-foreground", bg: "primary", min: 4.5, themes: BOTH },
  { fg: "primary-foreground", bg: "primary-hover", min: 4.5, themes: BOTH },
  { fg: "ring", bg: "card", min: 3, themes: BOTH },
  { fg: "ring", bg: "background", min: 3, themes: BOTH },
  { fg: "ring", bg: "sidebar", min: 3, themes: BOTH },
  { fg: "brand-600", bg: "selected", min: 3, themes: ["light"] },
  { fg: "brand-400", bg: "selected", min: 3, themes: ["dark"] },
];

const AVATAR_BUCKETS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
const AVATAR_PAIRS: readonly Pair[] = AVATAR_BUCKETS.map((bucket) => ({ fg: "avatar-" + String(bucket) + "-fg", bg: "avatar-" + String(bucket) + "-bg", min: 4.5, themes: BOTH }));

function failures(pairs: readonly Pair[]): string[] {
  return pairs.flatMap((pair) =>
    pair.themes.flatMap((theme) => {
      const ratio = contrast(token(theme, pair.fg), token(theme, pair.bg));
      return ratio + 0.005 >= pair.min ? [] : [theme + " " + pair.fg + "/" + pair.bg + " " + ratio.toFixed(2)];
    }),
  );
}

describe("021 AC-01 layered surfaces", () => {
  it("021 AC-01 light steps: sidebar < canvas < card", () => {
    expect(lightness("light", "sidebar")).toBeLessThan(lightness("light", "background"));
    expect(lightness("light", "background")).toBeLessThan(lightness("light", "card"));
  });

  it("021 AC-01 dark steps: sidebar < canvas < card < popover", () => {
    expect(lightness("dark", "sidebar")).toBeLessThan(lightness("dark", "background"));
    expect(lightness("dark", "background")).toBeLessThan(lightness("dark", "card"));
    expect(lightness("dark", "card")).toBeLessThan(lightness("dark", "popover"));
  });

  it("021 AC-01 SC-001 canvas to card is at least 0.035 (light) and 0.05 (dark)", () => {
    expect(lightness("light", "card") - lightness("light", "background") + EPSILON).toBeGreaterThanOrEqual(0.035);
    expect(lightness("dark", "card") - lightness("dark", "background") + EPSILON).toBeGreaterThanOrEqual(0.05);
  });

  it("021 AC-01 surfaces use cool greys (hue 265, chroma at most 0.012)", () => {
    for (const theme of BOTH) {
      for (const name of ["background", "sidebar", "muted", "accent", "border"]) {
        const [, chroma, hue] = token(theme, name);
        expect(chroma).toBeLessThanOrEqual(0.012);
        expect(hue).toBe(265);
      }
    }
  });
});

describe("021 AC-04 contrast pairs", () => {
  it("021 AC-04 every FR-009 pair meets its minimum in both themes", () => {
    expect(failures(PAIRS)).toEqual([]);
  });
});

describe("021 AC-05 brand scale and accent tokens", () => {
  it("021 AC-05 light primary and ring equal brand-600, primary-hover and selected-foreground equal brand-700", () => {
    expect(token("light", "primary")).toEqual(token("light", "brand-600"));
    expect(token("light", "ring")).toEqual(token("light", "brand-600"));
    expect(token("light", "primary-hover")).toEqual(token("light", "brand-700"));
    expect(token("light", "selected-foreground")).toEqual(token("light", "brand-700"));
  });

  it("021 AC-05 the sidebar active tint is the selected tint in both themes", () => {
    for (const theme of BOTH) expect(token(theme, "sidebar-accent")).toEqual(token(theme, "selected"));
  });

  it("021 AC-05 the brand scale has eleven steps at hue 272, darker as the step grows", () => {
    const steps = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((step) => token("light", "brand-" + String(step)));
    for (const [, , hue] of steps) expect(hue).toBe(272);
    for (let index = 1; index < steps.length; index += 1) {
      expect(steps[index]?.[0] ?? 1).toBeLessThan(steps[index - 1]?.[0] ?? 0);
    }
  });
});

describe("021 AC-06 soft semantic tones", () => {
  it("021 AC-06 ink on soft (4.5) and dot on soft (3) pass for the six tones in both themes", () => {
    expect(TONE_PAIRS).toHaveLength(12);
    expect(failures(TONE_PAIRS)).toEqual([]);
  });

  it("021 AC-06 the light pending dot on its soft tint is the tightest shape pair and still passes 3:1", () => {
    const ratio = contrast(token("light", "pending"), token("light", "pending-soft"));
    expect(ratio).toBeGreaterThanOrEqual(3);
    expect(ratio).toBeLessThan(3.3);
  });
});

describe("021 AC-09 avatar tokens", () => {
  it("021 AC-04 021 AC-09 the eight avatar initials pass 4.5:1 on their circle in both themes", () => {
    expect(failures(AVATAR_PAIRS)).toEqual([]);
  });

  it("021 AC-09 the worst avatar pair still clears 7:1 in light and 8:1 in dark", () => {
    const worst = (theme: "light" | "dark"): number => Math.min(...AVATAR_PAIRS.map((pair) => contrast(token(theme, pair.fg), token(theme, pair.bg))));
    expect(worst("light")).toBeGreaterThan(7);
    expect(worst("dark")).toBeGreaterThan(8);
  });
});
