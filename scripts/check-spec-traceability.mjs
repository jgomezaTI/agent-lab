/**
 * Cross acceptance ids in specs against tests.
 *   node scripts/check-spec-traceability.mjs
 *   node scripts/check-spec-traceability.mjs --spec specs/014-feature   (every AC of that spec needs a test)
 *   node scripts/check-spec-traceability.mjs --self-test
 *
 * node_modules and .git are never scanned: pnpm links workspace packages (and their
 * fixtures) under node_modules, which would otherwise be read as product tests.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ID = /\bAC-\d+\b/g;

function files(dir, out = [], skipFixtures = true) {
  let entries = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (name === "node_modules" || name === ".git") continue;
    const path = join(dir, name);
    if (skipFixtures && path.includes(`${join("scripts", "fixtures")}`)) continue;
    const info = statSync(path);
    if (info.isDirectory()) files(path, out, skipFixtures);
    else out.push(path);
  }
  return out;
}

export function trace(root, onlySpec = null) {
  const skip = !root.includes(`${join("scripts", "fixtures")}`);
  const specRoot = ["specs", "ac"].map((name) => join(root, name)).find((dir) => {
    try {
      return statSync(dir).isDirectory();
    } catch {
      return false;
    }
  });
  const specs = specRoot ? files(specRoot, [], skip).filter((path) => path.endsWith("spec.md")) : [];
  const tests = files(root, [], skip).filter((path) => /\.(spec|test|e2e)\.tsx?$/.test(path));
  const declared = new Set();
  const required = new Set();
  for (const path of specs) {
    const isRequired = onlySpec === null || relative(root, path).startsWith(onlySpec.replace(/\/+$/, "") + "/");
    for (const id of readFileSync(path, "utf8").match(ID) ?? []) {
      declared.add(id);
      if (isRequired) required.add(id);
    }
  }
  const cited = new Map();
  for (const path of tests) {
    for (const id of readFileSync(path, "utf8").match(ID) ?? []) {
      cited.set(id, cited.get(id) ?? relative(root, path));
    }
  }
  const missing = [...required].filter((id) => !cited.has(id));
  const unknown = [...cited.keys()].filter((id) => !declared.has(id));
  return { missing, unknown };
}

function report(root, onlySpec = null) {
  const { missing, unknown } = trace(root, onlySpec);
  if (missing.length === 0 && unknown.length === 0) {
    console.log("spec-traceability ok");
    return 0;
  }
  for (const id of missing) console.error(`spec-traceability: ${id} no tiene test`);
  for (const id of unknown) console.error(`spec-traceability: ${id} no está en la spec`);
  return 1;
}

if (process.argv.includes("--self-test")) {
  const base = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "spec-trace");
  const bad = report(join(base, "missing"));
  const ghost = report(join(base, "unknown"));
  const good = report(join(base, "ok"));
  const endToEnd = report(join(base, "e2e"));
  if (bad !== 1 || ghost !== 1 || good !== 0 || endToEnd !== 0) {
    console.error("spec-traceability self-test failed");
    process.exit(1);
  }
  console.log("spec-traceability self-test ok");
} else if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) {
  const flag = process.argv.indexOf("--spec");
  process.exit(report(process.cwd(), flag === -1 ? null : (process.argv[flag + 1] ?? null)));
}
