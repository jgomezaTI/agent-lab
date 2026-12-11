/** Fidelity gate helpers (split from fidelity.ts to respect the 300-line file budget). */
/* eslint-disable sonarjs/no-duplicate-string -- CSS property names are the comparison vocabulary of the fidelity gate */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, normalize, relative, resolve } from "node:path";
import { type Page } from "@playwright/test";
import { showsIcon } from "./fidelity-types.ts";
import type { Measured, Pair, ServeHandle, StateVisual, Tolerances } from "./fidelity-types.ts";
import { CSS_PROPS, equivalent, labelOf } from "./fidelity-css.ts";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".json": "application/json",
  ".png": "image/png",
};

export function serve(root: string): Promise<ServeHandle> {
  const rootResolved = resolve(root);
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const requested = decodeURIComponent(url.pathname);
    const relativePath = requested === "/" ? "index.html" : requested.replace(/^\/+/, "");
    const file = normalize(join(rootResolved, relativePath));
    const fromRoot = relative(rootResolved, file);
    if (fromRoot.startsWith("..") || !existsSync(file) || statSync(file).isDirectory()) {
      response.writeHead(404);
      response.end("not found");
      return;
    }
    response.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(response);
  });
  return new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("static server has no port"));
        return;
      }
      resolveListen({
        url: `http://127.0.0.1:${String(address.port)}/`,
        close: () =>
          new Promise((closeResolve, closeReject) => {
            server.close((error) => {
              if (error) closeReject(error);
              else closeResolve();
            });
          }),
      });
    });
  });
}

export async function measure(
  page: Page,
  request: { selector: string; properties: readonly string[]; fonts: readonly string[] },
): Promise<Measured> {
  const { selector, properties, fonts } = request;
  return page.evaluate(
    // eslint-disable-next-line complexity -- this callback runs in the browser page and cannot import helpers
    async ({ selector: target, properties: names, fonts: checks }) => {
      const element = document.querySelector(target);
      const fontResults: Record<string, boolean> = {};
      await document.fonts.ready;
      for (const check of checks) fontResults[check] = document.fonts.check(check);
      if (!element) {
        return {
          isMissing: true,
          tag: "",
          isImage: false,
          naturalWidth: 0,
          naturalHeight: 0,
          styles: {},
          fonts: fontResults,
          icon: "",
        };
      }
      const image = element instanceof HTMLImageElement ? element : element.querySelector("img");
      if (image instanceof HTMLImageElement) {
        try {
          await image.decode();
        } catch (error: unknown) {
          if (!(error instanceof Error)) throw error;
        }
      }
      const computed = getComputedStyle(element);
      const styles: Record<string, string> = {};
      for (const name of names) styles[name] = computed.getPropertyValue(name);
      const svg = element instanceof SVGElement ? element : null;
      let naturalWidth = 0;
      let naturalHeight = 0;
      if (image instanceof HTMLImageElement) {
        naturalWidth = image.naturalWidth;
        naturalHeight = image.naturalHeight;
      } else if (svg !== null) {
        naturalWidth = svg.clientWidth;
        naturalHeight = svg.clientHeight;
      }
      return {
        isMissing: false,
        tag: element.tagName,
        isImage: image instanceof HTMLImageElement || svg !== null,
        naturalWidth,
        naturalHeight,
        styles,
        fonts: fontResults,
        icon: "",
      };
    },
    { selector, properties, fonts },
  );
}

export function cssNames(properties: readonly string[]): string[] {
  const names: string[] = [];
  for (const property of properties) {
    for (const name of CSS_PROPS[property] ?? [property]) {
      if (!names.includes(name)) names.push(name);
    }
  }
  return names;
}

async function readState(page: Page, selector: string): Promise<StateVisual & { isMissing: boolean }> {
  return page.evaluate((target) => {
    const element = document.querySelector(target);
    if (!element) return { isMissing: true, color: "", backgroundColor: "", fontFamily: "", icon: "" };
    const computed = getComputedStyle(element);
    const classes = Array.from(element.classList);
    const faStyles = ["fa-solid", "fa-regular", "fa-brands", "fa-light", "fa-thin", "fa-duotone"];
    const faStyle = classes.find((name) => faStyles.includes(name));
    const glyph = classes.find((name) => name.startsWith("fa-") && !faStyles.includes(name) && name !== "fa");
    const text = element.textContent;
    const lucide = element.getAttribute("data-lucide");
    const dataIcon = element.getAttribute("data-icon");
    const isMaterial = classes.includes("material-symbols-outlined") || classes.includes("material-symbols");
    let icon = "";
    if (faStyle !== undefined && glyph !== undefined) icon = `fontawesome:${faStyle} ${glyph}`;
    else if (isMaterial) icon = `material-symbols:${text.trim()}`;
    else if (lucide !== null) icon = `lucide:${lucide}`;
    else if (dataIcon !== null) icon = dataIcon;
    return {
      isMissing: false,
      color: computed.color,
      backgroundColor: computed.backgroundColor,
      fontFamily: computed.fontFamily,
      icon,
    };
  }, selector);
}

export async function readInteractive(page: Page, selector: string, states: readonly string[]): Promise<Record<string, StateVisual & { isMissing: boolean }>> {
  await page.mouse.move(0, 0);
  const rest = await readState(page, selector);
  const found: Record<string, StateVisual & { isMissing: boolean }> = { rest };
  if (states.includes("hover") || states.includes("active")) {
    await page.locator(selector).hover();
    if (states.includes("hover")) found["hover"] = await readState(page, selector);
    if (states.includes("active")) {
      await page.mouse.down();
      found["active"] = await readState(page, selector);
      await page.mouse.up();
    }
  }
  await page.mouse.move(0, 0);
  return found;
}

function visualValue(state: StateVisual, property: string): string {
  if (property === "color") return state.color;
  if (property === "background-color" || property === "background") return state.backgroundColor;
  if (property === "font-family") return state.fontFamily;
  return "";
}

function stateGap(input: {
  label: string;
  pair: Pair;
  state: string;
  left: (StateVisual & { isMissing: boolean }) | undefined;
  right: (StateVisual & { isMissing: boolean }) | undefined;
  properties: string[];
  tolerances: Tolerances;
}): string[] {
  const { label, pair, state, left, right, properties, tolerances } = input;
  if (left === undefined || left.isMissing) return [`${label} no está en el prototipo (${pair.prototype})`];
  if (right === undefined || right.isMissing) return [`${label} no está en la app (${pair.app})`];
  const failures: string[] = [];
  for (const property of properties) {
    const prototypeValue = visualValue(left, property);
    const appValue = visualValue(right, property);
    const compared = property === "background" ? "background-color" : property;
    if (!equivalent({ property: compared, prototype: prototypeValue, app: appValue, tolerances })) {
      const prefix = state === "rest" ? property : `${state} ${property}`;
      failures.push(`${label} ${prefix} ${appValue} vs prototipo ${prototypeValue}`);
    }
  }
  return failures;
}

export function stateFailures(input: {
  pair: Pair;
  prototype: Record<string, StateVisual & { isMissing: boolean }>;
  app: Record<string, StateVisual & { isMissing: boolean }>;
  tolerances: Tolerances;
}): string[] {
  const { pair, prototype, app, tolerances } = input;
  const label = labelOf(pair.app);
  const failures: string[] = [];
  const states = pair.states ?? [];
  const properties = visualProperties(pair.properties);
  for (const state of states) {
    failures.push(...stateGap({ label, pair, state, left: prototype[state], right: app[state], properties, tolerances }));
  }
  failures.push(...iconGap({ label, pair, prototype, app }));
  return failures;
}

function visualProperties(requested: string[] | undefined): string[] {
  const allowed = new Set(["color", "background", "background-color", "font-family"]);
  return (requested ?? ["color", "background-color", "font-family"]).filter((property) => allowed.has(property));
}

function iconGap(input: {
  label: string;
  pair: Pair;
  prototype: Record<string, StateVisual & { isMissing: boolean }>;
  app: Record<string, StateVisual & { isMissing: boolean }>;
}): string[] {
  const { label, pair, prototype, app } = input;
  if (!showsIcon(pair)) return [];
  const prototypeIcon = prototype["rest"]?.icon ?? "";
  const appIcon = app["rest"]?.icon ?? "";
  if (prototypeIcon === appIcon) return [];
  return [`${label} icon ${appIcon || "ninguno"} vs prototipo ${prototypeIcon || "ninguno"}`];
}
