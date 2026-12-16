/**
 * WCAG 2.x contrast for the oklch tokens of index.css (spec 018 AC-01, reused by spec 021 FR-009).
 * Pure functions, no DOM: oklch -> OKLab -> linear sRGB (clipped) -> relative luminance.
 */
export type Triplet = readonly [number, number, number];
export type TokenMap = ReadonlyMap<string, Triplet>;

const OKLCH = /--([a-z0-9-]+):\s*oklch\(([^)]*)\)/g;
const DEGREES_PER_HALF_TURN = 180;
const WCAG_FLARE = 0.05;

/** OKLab -> LMS (cube roots) coefficients. */
const LAB_TO_LMS = {
  la: 0.3963377774,
  lb: 0.2158037573,
  ma: -0.1055613458,
  mb: -0.0638541728,
  sa: -0.0894841775,
  sb: -1.291485548,
} as const;

/** LMS -> linear sRGB coefficients. */
const LMS_TO_RGB = {
  rl: 4.0767416621,
  rm: -3.3077115913,
  rs: 0.2309699292,
  gl: -1.2684380046,
  gm: 2.6097574011,
  gs: -0.3413193965,
  bl: -0.0041960863,
  bm: -0.7034186147,
  bs: 1.707614701,
} as const;

/** Rec. 709 luminance weights used by WCAG. */
const LUMA = { red: 0.2126, green: 0.7152, blue: 0.0722 } as const;
const CUBE = 3;

function parseTriplet(value: string): Triplet | null {
  const [lightness, chroma, hue, extra] = (value.split("/")[0] ?? "").trim().split(/\s+/).map(Number);
  if (lightness === undefined || chroma === undefined || hue === undefined || extra !== undefined) return null;
  return [lightness, chroma, hue];
}

/** Reads the literal oklch tokens of one block (":root" or ".dark"); the block ends at its first "}". */
export function readTokens(css: string, selector: ":root" | ".dark"): TokenMap {
  const start = css.indexOf("\n" + selector + " {");
  if (start < 0) return new Map();
  const block = css.slice(start, css.indexOf("}", start));
  const tokens = new Map<string, Triplet>();
  for (const match of block.matchAll(OKLCH)) {
    const parsed = parseTriplet(match[2] ?? "");
    if (parsed !== null && match[1] !== undefined) tokens.set(match[1], parsed);
  }
  return tokens;
}

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function luminance([lightness, chroma, hue]: Triplet): number {
  const radians = (hue * Math.PI) / DEGREES_PER_HALF_TURN;
  const a = chroma * Math.cos(radians);
  const b = chroma * Math.sin(radians);
  const l = (lightness + LAB_TO_LMS.la * a + LAB_TO_LMS.lb * b) ** CUBE;
  const m = (lightness + LAB_TO_LMS.ma * a + LAB_TO_LMS.mb * b) ** CUBE;
  const s = (lightness + LAB_TO_LMS.sa * a + LAB_TO_LMS.sb * b) ** CUBE;
  const red = clamp(LMS_TO_RGB.rl * l + LMS_TO_RGB.rm * m + LMS_TO_RGB.rs * s);
  const green = clamp(LMS_TO_RGB.gl * l + LMS_TO_RGB.gm * m + LMS_TO_RGB.gs * s);
  const blue = clamp(LMS_TO_RGB.bl * l + LMS_TO_RGB.bm * m + LMS_TO_RGB.bs * s);
  return LUMA.red * red + LUMA.green * green + LUMA.blue * blue;
}

export function contrast(first: Triplet, second: Triplet): number {
  const [high, low] = [luminance(first), luminance(second)].sort((x, y) => y - x);
  return ((high ?? 0) + WCAG_FLARE) / ((low ?? 0) + WCAG_FLARE);
}

