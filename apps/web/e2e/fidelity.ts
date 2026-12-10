/**
 * Compares a static HTML prototype with the app using getComputedStyle.
 * Screenshot, video, and trace are not used.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { chromium, type Page } from "@playwright/test";
import { showsIcon } from "./fidelity-types.ts";
import type { FidelityMap, Measured, Pair, StateVisual, Tolerances } from "./fidelity-types.ts";
import { CSS_PROPS, DEFAULT_PROPERTIES, DEFAULT_TOLERANCES, equivalent, labelOf, motionGuard, readFlag, workspaceRoot } from "./fidelity-css.ts";
import { cssNames, measure, readInteractive, serve, stateFailures } from "./fidelity-measure.ts";

function recordedLine(selector: string, visual: StateVisual & { isMissing: boolean }, state: string): string {
  return `recorded ${labelOf(selector)} ${state} icon ${visual.icon || "ninguno"} color ${visual.color} background ${visual.backgroundColor} font ${visual.fontFamily}`;
}

function rootCustomProperty(css: string, name: string): string {
  const root = /:root\s*\{([^}]*)\}/.exec(css);
  if (!root) return "";
  const matched = new RegExp(`--${name}\\s*:\\s*([^;]+)`).exec(root[1] ?? "");
  return matched?.[1]?.trim() ?? "";
}

export function rootVariableTrap(prototypeCss: string, mismatchCss: string): string | undefined {
  const prototypeRoot = rootCustomProperty(prototypeCss, "sidebar-accent-foreground");
  const mismatchRoot = rootCustomProperty(mismatchCss, "sidebar-accent-foreground");
  if (prototypeRoot === "" || prototypeRoot.toLowerCase() !== mismatchRoot.toLowerCase()) {
    return "el fixture ya no comparte --sidebar-accent-foreground en :root";
  }
  if (!prototypeCss.includes("#123456")) return "el prototipo ya no fija el color computado #123456";
  if (!mismatchCss.includes("var(--sidebar-accent-foreground)")) {
    return "el caso negativo ya no pinta con la variable de :root";
  }
  return undefined;
}

function logoGaps(label: string, prototype: Measured, app: Measured): string[] {
  if (!app.isImage) {
    return [`${label} es texto vs prototipo imagen ${String(prototype.naturalWidth)}x${String(prototype.naturalHeight)}`];
  }
  const failures: string[] = [];
  if (prototype.naturalWidth <= 0 || app.naturalWidth <= 0 || prototype.naturalWidth !== app.naturalWidth) {
    failures.push(`${label} naturalWidth ${String(app.naturalWidth)} vs prototipo ${String(prototype.naturalWidth)}`);
  }
  if (prototype.naturalHeight !== app.naturalHeight) {
    failures.push(`${label} naturalHeight ${String(app.naturalHeight)} vs prototipo ${String(prototype.naturalHeight)}`);
  }
  return failures;
}

function comparePair(input: { pair: Pair; prototype: Measured; app: Measured; tolerances: Tolerances }): string[] {
  const { pair, prototype, app, tolerances } = input;
  const label = labelOf(pair.app);
  if (prototype.isMissing) return [`${label} no está en el prototipo (${pair.prototype})`];
  if (app.isMissing) return [`${label} no está en la app (${pair.app})`];
  if (pair.kind === "logo") return logoGaps(label, prototype, app);
  const failures: string[] = [];
  const requested = pair.properties ?? DEFAULT_PROPERTIES;
  for (const property of requested) {
    const parts = CSS_PROPS[property] ?? [property];
    const prototypeValue = parts.map((part) => prototype.styles[part] ?? "").join(" ").trim();
    const appValue = parts.map((part) => app.styles[part] ?? "").join(" ").trim();
    const isMatch = parts.every((part) =>
      equivalent({ property: part, prototype: prototype.styles[part] ?? "", app: app.styles[part] ?? "", tolerances }),
    );
    if (!isMatch) failures.push(`${label} ${property} ${appValue} vs prototipo ${prototypeValue}`);
  }
  return failures;
}

async function openPage(browser: Awaited<ReturnType<typeof chromium.launch>>, url: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await page.goto(url, { waitUntil: "load" });
  return page;
}

async function fontGaps(input: { prototypePage: Page; appPage: Page; probe: Pair | undefined; fonts: string[] }): Promise<string[]> {
  const { prototypePage, appPage, probe, fonts } = input;
  if (probe === undefined || fonts.length === 0) return [];
  const prototypeFonts = await measure(prototypePage, { selector: probe.prototype, properties: [], fonts });
  const appFonts = await measure(appPage, { selector: probe.app, properties: [], fonts });
  const failures: string[] = [];
  for (const check of fonts) {
    if (prototypeFonts.fonts[check] !== true) failures.push(`document.fonts.check(${check}) es false en el prototipo`);
    if (appFonts.fonts[check] !== true) failures.push(`document.fonts.check(${check}) es false en la app`);
  }
  return failures;
}

async function interactiveFailures(input: {
  pair: Pair;
  prototypePage: Page;
  appPage: Page;
  tolerances: Tolerances;
}): Promise<string[]> {
  const { pair, prototypePage, appPage, tolerances } = input;
  const states = pair.states ?? ["rest"];
  const prototypeStates = await readInteractive(prototypePage, pair.prototype, states);
  const appStates = await readInteractive(appPage, pair.app, states);
  for (const state of states) {
    const visual = prototypeStates[state];
    if (visual !== undefined && !visual.isMissing) {
      process.stdout.write(`${recordedLine(pair.prototype, visual, state)}\n`);
    }
  }
  return stateFailures({ pair, prototype: prototypeStates, app: appStates, tolerances });
}

async function pairFailures(input: {
  pair: Pair;
  prototypePage: Page;
  appPage: Page;
  tolerances: Tolerances;
}): Promise<string[]> {
  const { pair, prototypePage, appPage, tolerances } = input;
  const viewport = pair.viewport ?? { width: 1280, height: 800 };
  await prototypePage.setViewportSize(viewport);
  await appPage.setViewportSize(viewport);
  if ((pair.states?.length ?? 0) > 0 || showsIcon(pair)) {
    return interactiveFailures({ pair, prototypePage, appPage, tolerances });
  }
  const names = pair.kind === "logo" ? [] : cssNames(pair.properties ?? DEFAULT_PROPERTIES);
  const prototypeMeasured = await measure(prototypePage, { selector: pair.prototype, properties: names, fonts: [] });
  const appMeasured = await measure(appPage, { selector: pair.app, properties: names, fonts: [] });
  return comparePair({ pair, prototype: prototypeMeasured, app: appMeasured, tolerances });
}

export async function runFidelity(map: FidelityMap, prototypeDir: string, appTarget: string): Promise<string[]> {
  const tolerances = { ...DEFAULT_TOLERANCES, ...map.tolerances };
  const fonts = map.fonts ?? [];
  const failures: string[] = [];
  const isAppUrl = /^https?:\/\//.test(appTarget);
  const motion = motionGuard(prototypeDir, isAppUrl ? undefined : appTarget);
  if (motion !== undefined) failures.push(motion);
  const prototypeServer = await serve(prototypeDir);
  const appServer = isAppUrl ? undefined : await serve(appTarget);
  const browser = await chromium.launch();
  try {
    const prototypePage = await openPage(browser, prototypeServer.url);
    const appPage = await openPage(browser, appServer?.url ?? appTarget);
    failures.push(...(await fontGaps({ prototypePage, appPage, probe: map.pairs[0], fonts })));
    for (const pair of map.pairs) {
      failures.push(...(await pairFailures({ pair, prototypePage, appPage, tolerances })));
    }
    await appPage.mouse.move(0, 0);
    const contrast = await new AxeBuilder({ page: appPage }).withRules(["color-contrast"]).analyze();
    for (const violation of [...contrast.violations, ...contrast.incomplete]) {
      failures.push(`axe color-contrast ${String(violation.nodes.length)}`);
    }
  } finally {
    await browser.close();
    await prototypeServer.close();
    if (appServer) await appServer.close();
  }
  return failures;
}

function findMaps(root: string): string[] {
  const specs = join(root, "specs");
  if (!existsSync(specs)) return [];
  const found: string[] = [];
  const walk = (current: string): void => {
    for (const name of readdirSync(current)) {
      const path = join(current, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name === "fidelity-map.json") found.push(path);
    }
  };
  walk(specs);
  return found;
}

function loadMap(path: string): FidelityMap {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (typeof parsed !== "object" || parsed === null || !("pairs" in parsed) || !Array.isArray(parsed.pairs)) {
    throw new Error(`${path} must contain pairs`);
  }
  return parsed as FidelityMap;
}

async function runMapFile(mapPath: string, appOverride: string | undefined): Promise<number> {
  const map = loadMap(mapPath);
  const base = dirname(mapPath);
  const prototypeDir = resolve(base, readFlag("--prototype") ?? map.prototype ?? "");
  const appTarget = resolveTarget(base, appOverride ?? map.app);
  if (!existsSync(prototypeDir)) {
    process.stderr.write(`prototipo no encontrado: ${prototypeDir}\n`);
    return 1;
  }
  const failures = await runFidelity(map, prototypeDir, appTarget);
  if (failures.length === 0) {
    process.stdout.write(`fidelity ok ${mapPath}\n`);
    return 0;
  }
  for (const failure of failures) process.stderr.write(`${failure}\n`);
  return 1;
}

function resolveTarget(base: string, target: string | undefined): string {
  if (target === undefined || target === "") throw new Error("fidelity map needs app");
  if (/^https?:\/\//.test(target)) return target;
  return resolve(base, target);
}

function selfTest(): number {
  const prototypeCss = readFlag("--prototype-css");
  const mismatchCss = readFlag("--mismatch-css");
  if (prototypeCss === undefined || mismatchCss === undefined) {
    process.stderr.write("self-test needs --prototype-css and --mismatch-css\n");
    return 1;
  }
  const trap = rootVariableTrap(readFileSync(prototypeCss, "utf8"), readFileSync(mismatchCss, "utf8"));
  if (trap !== undefined) {
    process.stderr.write(`${trap}\n`);
    return 1;
  }
  process.stdout.write("la variable de :root coincide y el color computado no\n");
  return 0;
}

async function main(): Promise<number> {
  if (process.argv.includes("--self-test")) return selfTest();
  const explicit = readFlag("--map");
  const appOverride = readFlag("--app");
  if (explicit !== undefined) return runMapFile(resolve(explicit), appOverride);
  const maps = findMaps(workspaceRoot(process.cwd()));
  if (maps.length === 0) {
    process.stdout.write("no fidelity map; gate skipped\n");
    return 0;
  }
  let code = 0;
  for (const mapPath of maps) {
    const result = await runMapFile(mapPath, appOverride);
    if (result !== 0) code = result;
  }
  return code;
}

const isEntry =
  process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isEntry) {
  main()
    .then((code) => {
      process.exit(code);
    })
    .catch((error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : "fidelity failed"}\n`);
      process.exit(1);
    });
}
