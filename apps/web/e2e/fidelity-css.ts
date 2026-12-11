/** Fidelity gate helpers (split from fidelity.ts to respect the 300-line file budget). */
/* eslint-disable sonarjs/no-duplicate-string -- CSS property names are the comparison vocabulary of the fidelity gate */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import type { Tolerances } from "./fidelity-types.ts";

export const DEFAULT_TOLERANCES: Tolerances = { lengthPx: 0, durationMs: 0, colorChannel: 1 };

export const DEFAULT_PROPERTIES = [
  "color",
  "background",
  "font-family",
  "font-size",
  "font-weight",
  "padding",
  "width",
  "height",
  "border-radius",
  "box-shadow",
  "animation-name",
  "animation-duration",
  "transition",
] as const;

export const CSS_PROPS: Record<string, readonly string[]> = {
  color: ["color"],
  background: ["background-color", "background-image"],
  "background-color": ["background-color"],
  "background-image": ["background-image"],
  "font-family": ["font-family"],
  "font-size": ["font-size"],
  "font-weight": ["font-weight"],
  padding: ["padding"],
  width: ["width"],
  height: ["height"],
  "border-radius": ["border-radius"],
  "box-shadow": ["box-shadow"],
  "animation-name": ["animation-name"],
  "animation-duration": ["animation-duration"],
  transition: ["transition-property", "transition-duration", "transition-timing-function"],
};

const LENGTH_PROPS = ["padding", "width", "height", "font-size", "border-radius"] as const;
const DURATION_PROPS = ["animation-duration", "transition-duration"] as const;
const COLOR_PROPS = ["color", "background-color"] as const;

export function workspaceRoot(start: string): string {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return start;
    dir = parent;
  }
}

export function readFlag(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index === -1) return undefined;
  const value = process.argv[index + 1];
  if (value === undefined || value.startsWith("--")) return undefined;
  return value;
}

export function labelOf(selector: string): string {
  const matched = /data-testid\s*=\s*["']?([^"'\]]+)/.exec(selector);
  return matched?.[1] ?? selector;
}

function clampByte(channel: number): number {
  return Math.max(0, Math.min(255, Math.round(channel)));
}

function srgbByte(linear: number): number {
  const value = linear <= 0.0031308 ? 12.92 * linear : 1.055 * Math.pow(linear, 1 / 2.4) - 0.055;
  return clampByte(value * 255);
}

function oklchToRgb(lightness: number, chroma: number, hueDeg: number): [number, number, number] {
  const hue = (hueDeg * Math.PI) / 180;
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);
  const lmsL = lightness + 0.3963377774 * a + 0.2158037573 * b;
  const lmsM = lightness - 0.1055613458 * a - 0.0638541728 * b;
  const lmsS = lightness - 0.0894841775 * a - 1.291485548 * b;
  const l = lmsL ** 3;
  const m = lmsM ** 3;
  const s = lmsS ** 3;
  return [
    srgbByte(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    srgbByte(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    srgbByte(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

function hexToRgb(hex: string): [number, number, number] | undefined {
  const body = hex.slice(1);
  const expanded = body.length === 3 ? body.split("").map((part) => part + part).join("") : body.slice(0, 6);
  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) return undefined;
  return [
    Number.parseInt(expanded.slice(0, 2), 16),
    Number.parseInt(expanded.slice(2, 4), 16),
    Number.parseInt(expanded.slice(4, 6), 16),
  ];
}

function canonicalColor(input: string): string | undefined {
  const value = input.trim().toLowerCase();
  if (value.startsWith("#")) {
    const rgb = hexToRgb(value);
    return rgb ? `rgb(${String(rgb[0])}, ${String(rgb[1])}, ${String(rgb[2])})` : undefined;
  }
  const oklch = /^oklch\(\s*([0-9.]+)%?\s+([0-9.]+)\s+([0-9.]+)/.exec(value);
  if (oklch) {
    const lightness = Number(oklch[1]);
    const scaled = value.includes("%") || lightness > 1 ? lightness / 100 : lightness;
    const rgb = oklchToRgb(scaled, Number(oklch[2]), Number(oklch[3]));
    return `rgb(${String(rgb[0])}, ${String(rgb[1])}, ${String(rgb[2])})`;
  }
  const rgb = /^rgba?\(\s*([0-9.]+)[,\s]+([0-9.]+)[,\s]+([0-9.]+)/.exec(value);
  if (!rgb) return undefined;
  return `rgb(${String(clampByte(Number(rgb[1])))}, ${String(clampByte(Number(rgb[2])))}, ${String(clampByte(Number(rgb[3])))})`;
}

function normalizeColors(value: string): string {
  return value.replace(/oklch\([^)]*\)|rgba?\([^)]*\)|#[0-9a-fA-F]{3,8}/g, (part) => canonicalColor(part) ?? part);
}

function fontWeight(value: string): string {
  const named: Record<string, string> = { normal: "400", bold: "700" };
  return named[value.trim().toLowerCase()] ?? value.trim();
}

export function fontFamily(value: string): string {
  return value.toLowerCase().replace(/["']/g, "").replace(/\s+/g, " ").trim();
}

function lengthNumbers(value: string): number[] | undefined {
  const parts = value.trim().split(/\s+/);
  if (parts.length === 0) return undefined;
  const numbers: number[] = [];
  for (const part of parts) {
    const matched = /^(-?[0-9.]+)px$/.exec(part);
    if (!matched) return undefined;
    numbers.push(Number(matched[1]));
  }
  return numbers;
}

export function durationMs(value: string): number[] | undefined {
  const matches = value.match(/-?[0-9.]+m?s/g);
  if (!matches || matches.length === 0) return undefined;
  return matches.map((part) => (part.endsWith("ms") ? Number(part.slice(0, -2)) : Number(part.slice(0, -1)) * 1000));
}

function sameNumbers(left: number[], right: number[], tolerance: number): boolean {
  if (left.length !== right.length) return false;
  return left.every((item, index) => Math.abs(item - (right[index] ?? 0)) <= tolerance);
}

function named(group: readonly string[], property: string): boolean {
  for (const item of group) {
    if (item === property) return true;
  }
  return false;
}

function matchedNumbers(
  left: number[] | undefined,
  right: number[] | undefined,
  tolerance: number,
): boolean | undefined {
  if (left === undefined || right === undefined) return undefined;
  return sameNumbers(left, right, tolerance);
}

function rgbChannels(value: string): number[] | undefined {
  const color = canonicalColor(value);
  if (color === undefined) return undefined;
  return color.match(/[0-9]+/g)?.map(Number) ?? [];
}

function plainStyle(property: string, value: string): string {
  if (property === "box-shadow" || property === "background-image") {
    return normalizeColors(value).replace(/\s+/g, " ");
  }
  return value.replace(/\s+/g, " ").trim();
}

export function equivalent(input: { property: string; prototype: string; app: string; tolerances: Tolerances }): boolean {
  const { property, prototype, app, tolerances } = input;
  if (named(COLOR_PROPS, property)) {
    const isMatched = matchedNumbers(rgbChannels(prototype), rgbChannels(app), tolerances.colorChannel);
    if (isMatched !== undefined) return isMatched;
  }
  if (named(LENGTH_PROPS, property)) {
    const isMatched = matchedNumbers(lengthNumbers(prototype), lengthNumbers(app), tolerances.lengthPx);
    if (isMatched !== undefined) return isMatched;
  }
  if (named(DURATION_PROPS, property)) {
    const isMatched = matchedNumbers(durationMs(prototype), durationMs(app), tolerances.durationMs);
    if (isMatched !== undefined) return isMatched;
  }
  if (property === "font-weight") return fontWeight(prototype) === fontWeight(app);
  if (property === "font-family") return fontFamily(prototype) === fontFamily(app);
  return plainStyle(property, prototype) === plainStyle(property, app);
}

function cssFiles(dir: string): string[] {
  const found: string[] = [];
  const walk = (current: string): void => {
    for (const name of readdirSync(current)) {
      const path = join(current, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith(".css")) found.push(path);
    }
  };
  walk(dir);
  return found;
}

export function motionGuard(prototypeDir: string, appDir: string | undefined): string | undefined {
  const prototypeCss = cssFiles(prototypeDir).map((path) => readFileSync(path, "utf8")).join("\n");
  if (!prototypeCss.includes("@keyframes")) return undefined;
  if (!prototypeCss.includes("prefers-reduced-motion")) {
    return "el prototipo define @keyframes sin prefers-reduced-motion";
  }
  if (appDir === undefined) return undefined;
  const appCss = cssFiles(appDir).map((path) => readFileSync(path, "utf8")).join("\n");
  if (!appCss.includes("prefers-reduced-motion")) {
    return "la app omite prefers-reduced-motion y el prototipo define @keyframes";
  }
  return undefined;
}
