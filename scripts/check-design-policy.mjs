/**
 * Anti "AI-made" visual policy (spec 018 FR-014): no gradients, blur/backdrop glass,
 * drop or large shadows, no emoji/pictographs and no decorative images in the web UI sources; loading and error states carry no svg/img (019);
 * the empty state may carry one decorative in-house svg (aria-hidden) but no image (020 D-4); dashed or dotted borders and anything off the fixed spacing and type scale are out (020 FR-020);
 * shadows only through shadow-card/popover/dialog, neutral and with blur <= 32 px (021 FR-025). A rule has a "pattern" or a "test(line)".
 *   node scripts/check-design-policy.mjs
 *   node scripts/check-design-policy.mjs --self-test
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOTS = ["apps/web/src", "apps/web/public", "apps/web/index.html", "packages/ui/src"];
const EXTENSIONS = /\.(tsx?|css|html|js|mjs)$/;

// Spec 021 FR-025: a shadow is neutral (black, white or grey; oklch chroma <= 0.03) and never blurs more than 32 px.
const MAX_SHADOW_BLUR_PX = 32;
const MAX_SHADOW_CHROMA = 0.03;
const BLUR_POSITION = 2;
const SHADOW_SOURCES = [/box-shadow\s*:\s*([^;}]+)/g, /--shadow-[\w-]+\s*:\s*([^;}]+)/g, /(?<![\w-])shadow-\[([^\]]+)\]/g];

function splitTopLevel(value) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

function isNeutralColor(color) {
  const oklch = /^oklch\(\s*[\d.]+%?\s+([\d.]+)/.exec(color);
  if (oklch) return Number(oklch[1]) <= MAX_SHADOW_CHROMA;
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(color);
  if (rgb) return rgb[1] === rgb[2] && rgb[2] === rgb[3];
  const hex = /^#([\da-f])([\da-f])([\da-f])(?:[\da-f])?$|^#([\da-f]{2})([\da-f]{2})([\da-f]{2})(?:[\da-f]{2})?$/i.exec(color);
  if (hex) {
    const [r, g, b] = hex[1] ? [hex[1], hex[2], hex[3]] : [hex[4], hex[5], hex[6]];
    return r.toLowerCase() === g.toLowerCase() && g.toLowerCase() === b.toLowerCase();
  }
  return /^(?:black|white|transparent|gr[ae]y|var\(.*\))$/i.test(color);
}

function shadowColor(text) {
  const fn = /(?:oklch|rgba?|hsla?|color)\([^)]*\)/i.exec(text);
  if (fn) return fn[0];
  const hex = /#[\da-f]{3,8}\b/i.exec(text);
  if (hex) return hex[0];
  const named = text.replace(/-?[\d.]+(?:px|rem|em)?/g, " ").match(/[a-z][\w-]*(?:\([^)]*\))?/gi) ?? [];
  return named.find((word) => word.toLowerCase() !== "inset") ?? null;
}

function isGlow(shadow) {
  const text = shadow.replace(/_/g, " ");
  const lengths = text.replace(/[a-z-]+\([^)]*\)/gi, " ").match(/-?[\d.]+(?:px|rem|em)?(?=\s|$)/g) ?? [];
  if (Number.parseFloat(lengths[BLUR_POSITION] ?? "0") > MAX_SHADOW_BLUR_PX) return true;
  const color = shadowColor(text);
  return color !== null && !isNeutralColor(color);
}

export function hasGlow(line) {
  for (const source of SHADOW_SOURCES) {
    for (const match of line.matchAll(source)) {
      const value = (match[1] ?? "").trim();
      if (value === "none" || value.startsWith("var(")) continue;
      if (splitTopLevel(value).some(isGlow)) return true;
    }
  }
  return false;
}

export const RULES = [
  { id: "gradient", pattern: /(?:linear|radial|conic)-gradient\(|(?<![\w-])bg-(?:gradient-to|linear|radial|conic)(?![\w])|(?<![\w-])bg-(?:linear|radial|conic)-/ },
  { id: "gradient-stop", pattern: /(?<![\w-])(?:from|via|to)-(?:\[[^\]]+\]|transparent|current|black|white|inherit|[a-z]+-\d{2,3}|primary|secondary|accent|muted|foreground|background|card|popover|destructive|success|danger|pending|merged|sidebar|selected)(?:\/\d+)?(?![\w-])/ },
  { id: "backdrop", pattern: /(?<![\w-])backdrop-(?:blur|filter)|backdrop-filter\s*:/ },
  { id: "blur", pattern: /(?<![\w-])blur-(?:none|xs|sm|md|lg|xl|2xl|3xl|\[)|(?<![\w-])blur(?=["'\s`])|filter\s*:\s*blur\(/ },
  { id: "drop-shadow", pattern: /drop-shadow/ },
  { id: "large-shadow", pattern: /(?<![\w-])shadow-(?:md|lg|xl|2xl)(?![\w-])/ },
  // Spec 021 FR-025: elevation only through the three shadow tokens (shadow-md/lg/xl/2xl stay "large-shadow").
  { id: "shadow-allowlist", file: /(?<!\.(?:test|spec))\.(?:tsx?|css|html|js|mjs)$/, pattern: /(?<![\w-])shadow-(?!(?:none|card|popover|dialog|md|lg|xl|2xl)(?![\w-]))[\w[]/ },
  { id: "glow", test: hasGlow },
  // Spec 021 FR-006: the brand accent only on the primary button and the current nav item (focus ring and selection use tokens, not classes).
  {
    id: "accent-scope",
    file: /^(?!.*(?:packages\/ui\/src\/components\/button\.tsx|apps\/web\/src\/shell\/sidebar-nav\.tsx|\.(?:test|spec)\.tsx?)$).*\.(?:tsx?|html|js|mjs)$/,
    pattern: /(?<![\w-])(?:bg|text|border|ring|fill|stroke|outline)-(?:primary-hover|primary|brand-\d+)(?![\w-])/,
  },
  { id: "pictograph", pattern: /\p{Extended_Pictographic}/u },
  // Spec 019 FR-006: loading and error states are text only. Spec 020 FR-006 (decision D-4) replaces 019 FR-008 for the empty state: one quiet in-house glyph.
  // Spec 018 FR-014 (019 improvement): no decorative imagery, i.e. an img with empty alt or anything marked presentation/none.
  { id: "decorative-image", pattern: /<img\b[^>]*\balt=(?:""|''|\{""\}|\{''\})|\brole=(?:"|'|\{")(?:presentation|none)\b/ },
  { id: "empty-state-art", file: /(?:list-state|problem-message)[^/]*\.tsx$/, pattern: /<(?:svg|img)\b/ },
  // Spec 020 FR-006: the empty state's glyph is an svg hidden from assistive technology (written on one line), never an image.
  { id: "empty-state-image", file: /empty-state[^/]*\.tsx$/, pattern: /<img\b/ },
  // Spec 021 FR-012: the empty state draws its art only through the central <Icon>; no literal svg or img at all.
  { id: "empty-state-icon-only", file: /empty-state[^/]*\.tsx$/, pattern: /<(?:svg|img)\b/ },
  { id: "empty-state-svg-visible", file: /empty-state[^/]*\.tsx$/, pattern: /<svg\b(?![^>]*\baria-hidden="true")/ },
  { id: "dashed-border", pattern: /(?<![\w-])border-(?:dashed|dotted)(?![\w-])|border(?:-\w+)?-style\s*:\s*(?:dashed|dotted)/ },
  // Spec 020 FR-020: one fixed scale. Spacing 4/8/12/16/24/32/48 px (Tailwind 1, 2, 3, 4, 6, 8, 12), text 12/13/14/16/24 px
  // (text-xs, text-[13px], text-sm, text-base, text-2xl). Half steps, 5/7/10 steps and arbitrary pixel values are out.
  {
    id: "layout-scale",
    file: /apps\/web\/src\/(?!.*\.(?:test|spec)\.tsx?$).*\.tsx?$/,
    pattern: /(?<![\w-])-?(?:p|px|py|pt|pb|pl|pr|ps|pe|m|mx|my|mt|mb|ml|mr|ms|me|gap|gap-x|gap-y|space-x|space-y)-(?!(?:0|1|2|3|4|6|8|12|px|auto)(?![\w.]))[\d[]|(?<![\w-])text-(?:lg|xl|[3-9]xl)(?![\w-])|(?<![\w-])text-\[(?!13px\])/,
  },
  // An illustration handed to EmptyState through a prop is caught wherever the call lives.
  { id: "empty-state-prop-art", pattern: /<EmptyState\b(?:(?!<\/EmptyState>).)*?<(?:svg|img)\b/ },
];

function collect(path, acc) {
  if (!existsSync(path)) return acc;
  if (statSync(path).isDirectory()) {
    for (const name of readdirSync(path)) {
      if (name === "node_modules" || name === "dist") continue;
      collect(join(path, name), acc);
    }
  } else if (EXTENSIONS.test(path)) acc.push(path);
  return acc;
}

export function designViolations(root) {
  const problems = [];
  for (const file of ROOTS.flatMap((item) => collect(join(root, item), []))) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, index) => {
      for (const rule of RULES) {
        if (rule.file !== undefined && !rule.file.test(file)) continue;
        const hit = rule.test === undefined ? rule.pattern.test(line) : rule.test(line);
        if (hit) problems.push(`${relative(root, file)}:${String(index + 1)} ${rule.id}`);
      }
    });
  }
  return problems;
}

function selfTest() {
  const base = fileURLToPath(new URL("fixtures/design-policy/", import.meta.url));
  const bad = designViolations(join(base, "bad"));
  const missing = RULES.map((rule) => rule.id).filter((id) => !bad.some((line) => line.endsWith(` ${id}`)));
  if (missing.length > 0) {
    console.error(`design-policy: el fixture malo no gatilla ${missing.join(", ")}`);
    process.exit(1);
  }
  const good = designViolations(join(base, "ok"));
  if (good.length > 0) {
    console.error(`design-policy: falso positivo en el fixture bueno: ${good.join("; ")}`);
    process.exit(1);
  }
  console.log("check-design-policy self-test ok");
}

if (process.argv.includes("--self-test")) selfTest();
else {
  const live = designViolations(fileURLToPath(new URL("..", import.meta.url)));
  if (live.length > 0) {
    for (const line of live) console.error(`design-policy: ${line}`);
    process.exit(1);
  }
  console.log("check-design-policy ok");
}
