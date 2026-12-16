/**
 * Colour math for Playwright measurements (spec 021): Chromium reports oklch() tokens as oklch() and
 * everything else as rgb()/rgba(). Both are turned into OKLCH and WCAG luminance on the Node side.
 */
export interface Oklch {
  readonly l: number;
  readonly c: number;
  readonly h: number;
  readonly alpha: number;
}

const toLinear = (value: number): number => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const clip = (value: number): number => Math.min(1, Math.max(0, value));

function fromLinearRgb([r, g, b]: readonly [number, number, number], alpha: number): Oklch {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const hue = (Math.atan2(bb, a) * 180) / Math.PI;
  return { l: lightness, c: Math.hypot(a, bb), h: hue < 0 ? hue + 360 : hue, alpha };
}

export function parseColor(value: string): Oklch | null {
  const oklch = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+|none)(?:\s*\/\s*([\d.]+)(%?))?\s*\)$/.exec(value.trim());
  if (oklch) {
    const alpha = oklch[5] === undefined ? 1 : Number(oklch[5]) / (oklch[6] === "%" ? 100 : 1);
    return { l: Number(oklch[1]) / (oklch[2] === "%" ? 100 : 1), c: Number(oklch[3]), h: oklch[4] === "none" ? 0 : Number(oklch[4]), alpha };
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/.exec(value.trim());
  if (rgb) return fromLinearRgb([toLinear(Number(rgb[1]) / 255), toLinear(Number(rgb[2]) / 255), toLinear(Number(rgb[3]) / 255)], rgb[4] === undefined ? 1 : Number(rgb[4]));
  return null;
}

export function luminanceOf(color: Oklch): number {
  const radians = (color.h * Math.PI) / 180;
  const a = color.c * Math.cos(radians);
  const b = color.c * Math.sin(radians);
  const l = (color.l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (color.l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (color.l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const red = clip(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const green = clip(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const blue = clip(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** WCAG ratio of two opaque computed colours; null when either cannot be parsed. */
export function contrastOf(first: string, second: string): number | null {
  const one = parseColor(first);
  const two = parseColor(second);
  if (one === null || two === null) return null;
  const [high, low] = [luminanceOf(one), luminanceOf(two)].sort((x, y) => y - x);
  return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
}

