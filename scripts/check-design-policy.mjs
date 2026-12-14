/**
 * Anti "AI-made" visual policy (spec 018 FR-014): no gradients, blur/backdrop glass,
 * drop or large shadows, no emoji/pictographs and no decorative images in the web UI sources; loading and error states carry no svg/img (019);
 * the empty state may carry one decorative in-house svg (aria-hidden) but no image (020); dashed or dotted borders, off-scale type and arbitrary pixel spacing are out (020).
 *   node scripts/check-design-policy.mjs
 *   node scripts/check-design-policy.mjs --self-test
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOTS = ["apps/web/src", "apps/web/public", "apps/web/index.html", "packages/ui/src"];
const EXTENSIONS = /\.(tsx?|css|html|js|mjs)$/;
export const RULES = [
  { id: "gradient", pattern: /(?:linear|radial|conic)-gradient\(|(?<![\w-])bg-(?:gradient-to|linear|radial|conic)(?![\w])|(?<![\w-])bg-(?:linear|radial|conic)-/ },
  { id: "gradient-stop", pattern: /(?<![\w-])(?:from|via|to)-(?:\[[^\]]+\]|transparent|current|black|white|inherit|[a-z]+-\d{2,3}|primary|secondary|accent|muted|foreground|background|card|popover|destructive|success|danger|pending|merged|sidebar|selected)(?:\/\d+)?(?![\w-])/ },
  { id: "backdrop", pattern: /(?<![\w-])backdrop-(?:blur|filter)|backdrop-filter\s*:/ },
  { id: "blur", pattern: /(?<![\w-])blur-(?:none|xs|sm|md|lg|xl|2xl|3xl|\[)|(?<![\w-])blur(?=["'\s`])|filter\s*:\s*blur\(/ },
  { id: "drop-shadow", pattern: /drop-shadow/ },
  { id: "large-shadow", pattern: /(?<![\w-])shadow-(?:md|lg|xl|2xl)(?![\w-])/ },
  { id: "pictograph", pattern: /\p{Extended_Pictographic}/u },
  // Spec 019 FR-006: loading and error states are text only. Spec 020 FR-004 lets the empty state carry one quiet in-house glyph.
  // Spec 018 FR-014 (019 improvement): no decorative imagery, i.e. an img with empty alt or anything marked presentation/none.
  { id: "decorative-image", pattern: /<img\b[^>]*\balt=(?:""|''|\{""\}|\{''\})|\brole=(?:"|'|\{")(?:presentation|none)\b/ },
  { id: "empty-state-art", file: /(?:list-state|problem-message)[^/]*\.tsx$/, pattern: /<(?:svg|img)\b/ },
  // Spec 020 FR-004: the empty state's glyph is an svg hidden from assistive technology (written on one line), never an image.
  { id: "empty-state-image", file: /empty-state[^/]*\.tsx$/, pattern: /<img\b/ },
  { id: "empty-state-svg-visible", file: /empty-state[^/]*\.tsx$/, pattern: /<svg\b(?![^>]*\baria-hidden="true")/ },
  // Spec 020 FR-007: Refactoring UI, fewer borders and a fixed scale. No dashed/dotted frames, only the type scale 12/13/14/16/20 px (28 px for metrics), no arbitrary pixel spacing.
  { id: "dashed-border", pattern: /(?<![\w-])border-(?:dashed|dotted)(?![\w-])|border(?:-\w+)?-style\s*:\s*(?:dashed|dotted)/ },
  { id: "type-scale", file: /apps\/web\/src\/(?!.*\.(?:test|spec)\.tsx?$).*\.tsx?$/, pattern: /(?<![\w-])text-(?:lg|2xl|3xl|4xl|5xl|6xl|7xl|8xl|9xl)(?![\w-])|(?<![\w-])text-\[(?!13px\]|28px\])\d+(?:\.\d+)?(?:px|rem)\]/ },
  { id: "spacing-scale", file: /apps\/web\/src\/(?!.*\.(?:test|spec)\.tsx?$).*\.tsx?$/, pattern: /(?<![\w-])-?(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y)-\[\d+(?:\.\d+)?(?:px|rem)\]/ },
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
        if (rule.pattern.test(line)) problems.push(`${relative(root, file)}:${String(index + 1)} ${rule.id}`);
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
