/**
 * Cross acceptance ids in specs against tests.
 *   node scripts/check-spec-traceability.mjs
 *   node scripts/check-spec-traceability.mjs --spec specs/014-feature   (every AC of that spec needs a test)
 *   node scripts/check-spec-traceability.mjs --self-test
 *
 * Specs numbered NAMESPACED_FROM or later resolve ids per spec: a test must cite "018 AC-01",
 * so an "AC-01" of another spec never counts. Older specs (001-017) keep the legacy bare "AC-NN"
 * match, which their tests already use.
 *
 * node_modules and .git are never scanned: pnpm links workspace packages (and their
 * fixtures) under node_modules, which would otherwise be read as product tests.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ID = /\bAC-\d+\b/g;
const SCOPED_ID = /\b(\d{3}) (AC-\d+)\b/g;
const SPEC_NUMBER = /^(\d{3})-/;
export const NAMESPACED_FROM = 18;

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
    if (skipFixtures && path.includes(join("scripts", "fixtures"))) continue;
    const info = statSync(path);
    if (info.isDirectory()) files(path, out, skipFixtures);
    else out.push(path);
  }
  return out;
}

function specNumber(path) {
  const match = SPEC_NUMBER.exec(basename(dirname(path)));
  return match ? match[1] : null;
}

function isNamespaced(number) {
  return number !== null && Number(number) >= NAMESPACED_FROM;
}

export function trace(root, onlySpec = null) {
  const skip = !root.includes(join("scripts", "fixtures"));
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
  const declaredScoped = new Set();
  const required = new Set();
  for (const path of specs) {
    const isRequired = onlySpec === null || relative(root, path).startsWith(onlySpec.replace(/\/+$/, "") + "/");
    const number = specNumber(path);
    for (const id of readFileSync(path, "utf8").match(ID) ?? []) {
      declared.add(id);
      const key = isNamespaced(number) ? number + " " + id : id;
      if (isNamespaced(number)) declaredScoped.add(key);
      if (isRequired) required.add(key);
    }
  }
  const cited = new Map();
  const unknown = new Set();
  for (const path of tests) {
    const text = readFileSync(path, "utf8");
    for (const id of text.match(ID) ?? []) {
      cited.set(id, cited.get(id) ?? relative(root, path));
      if (!declared.has(id)) unknown.add(id);
    }
    for (const [, number, id] of text.matchAll(SCOPED_ID)) {
      const key = number + " " + id;
      cited.set(key, cited.get(key) ?? relative(root, path));
      if (isNamespaced(number) && !declaredScoped.has(key)) unknown.add(key);
    }
  }
  const missing = [...required].filter((id) => !cited.has(id));
  return { missing, unknown: [...unknown] };
}

function report(root, onlySpec = null) {
  const { missing, unknown } = trace(root, onlySpec);
  if (missing.length === 0 && unknown.length === 0) {
    console.log("spec-traceability ok");
    return 0;
  }
  for (const id of missing) console.error("spec-traceability: " + id + " no tiene test");
  for (const id of unknown) console.error("spec-traceability: " + id + " no está en la spec");
  return 1;
}

if (process.argv.includes("--self-test")) {
  const base = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "spec-trace");
  const expected = {
    missing: 1,
    unknown: 1,
    ok: 0,
    e2e: 0,
    "scoped-bare-only": 1,
    "scoped-other-spec": 1,
    "scoped-unknown": 1,
    "scoped-ok": 0,
  };
  const failures = Object.entries(expected).filter(([name, code]) => report(join(base, name)) !== code);
  if (failures.length > 0) {
    console.error("spec-traceability self-test failed: " + failures.map(([name]) => name).join(", "));
    process.exit(1);
  }
  console.log("spec-traceability self-test ok");
} else if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) {
  const flag = process.argv.indexOf("--spec");
  process.exit(report(process.cwd(), flag === -1 ? null : (process.argv[flag + 1] ?? null)));
}
