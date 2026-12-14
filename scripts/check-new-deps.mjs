/**
 * New lockfile packages must exist, be 30 days old, and use an allowed license.
 * The license is the one published for the pinned version.
 * A registry cache is accepted only outside the worktree (actions/cache).
 *   node scripts/check-new-deps.mjs --self-test
 *   node scripts/check-new-deps.mjs --base origin/master
 */
import { readFileSync, mkdirSync, writeFileSync, existsSync, realpathSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const HOURS_PER_DAY = 24;
const MINUTES_PER_HOUR = 60;
const SECONDS_PER_MINUTE = 60;
const MS_PER_SECOND = 1000;
const DAY = HOURS_PER_DAY * MINUTES_PER_HOUR * SECONDS_PER_MINUTE * MS_PER_SECOND;
const MIN_PACKAGE_AGE_DAYS = 30;
const REQUEST_TIMEOUT_MS = 8000;
const HTTP_NOT_FOUND = 404;
export const REGISTRY_CACHE_REL = "node_modules/.cache/npm-registry";
export const REGISTRY_CACHE_SCHEMA = "schema-2";
const HEADER = /^ {2}['"]?((?:@[a-z0-9-]+\/)?[a-z0-9._-]+)@([^:'"\s]+)/;
const STRICT_SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const INTEGRITY = /integrity:\s*(sha512-[A-Za-z0-9+/=_-]+)/;

export function packageEntries(lock) {
  const entries = [];
  let current = null;
  for (const line of lock.split("\n")) {
    const header = HEADER.exec(line);
    if (header && line.trimEnd().endsWith(":")) {
      current = { name: header[1], version: header[2].replace(/\(.*/, ""), integrity: "" };
      entries.push(current);
      continue;
    }
    if (!current || !line.startsWith("    ")) {
      current = null;
      continue;
    }
    const integrity = INTEGRITY.exec(line);
    if (integrity && !current.integrity) current.integrity = integrity[1];
  }
  return entries;
}

/**
 * One entry per name@version. A pin appears under `packages:` (with integrity) and again under
 * `snapshots:` (without it); keep the entry that carries the integrity.
 */
export function uniquePins(entries) {
  const byPin = new Map();
  for (const entry of entries) {
    const key = `${entry.name}@${entry.version}`;
    const known = byPin.get(key);
    if (!known || (!known.integrity && entry.integrity)) byPin.set(key, entry);
  }
  return [...byPin.values()];
}

export function packageNames(lock) {
  return new Set(packageEntries(lock).map((entry) => entry.name));
}

function allowedLicenses(root) {
  const gates = JSON.parse(readFileSync(join(root, "quality-gates.json"), "utf8"));
  return new Set(gates.deps.allowedLicenses);
}

function bareName(pin) {
  const at = pin.lastIndexOf("@");
  return at > 0 ? pin.slice(0, at) : pin;
}

function waived(body, name) {
  const section = body.split("## Excepciones de gates")[1] ?? "";
  return section.includes(name) || section.includes(bareName(name));
}

export function review(names, registry, licenses, now, body) {
  const problems = [];
  for (const name of names) {
    if (waived(body, name)) continue;
    const record = registry[name];
    if (!record) {
      problems.push(`${name}: el registro npm no tiene el paquete`);
      continue;
    }
    if (!record.responded) {
      problems.push(`${name}: el registro npm no respondió`);
      continue;
    }
    const version = versionOfPin(name);
    if (version && !isStrictSemver(version)) {
      problems.push(`${name}: versión fuera de semver estricto`);
      continue;
    }
    if (version && !record.integrity) {
      problems.push(`${name}: el lockfile no trae integridad`);
      continue;
    }
    if (version && (typeof record.publishedVersion !== "string" || record.publishedVersion !== version || record.versionMismatch)) {
      problems.push(`${name}: la versión del registro no es la pineada`);
      continue;
    }
    if (version && (typeof record.integrity !== "string" || typeof record.publishedIntegrity !== "string" || record.publishedIntegrity !== record.integrity)) {
      problems.push(`${name}: la integridad no coincide con el lockfile`);
      continue;
    }
    if (record.integrityMismatch) problems.push(`${name}: la integridad no coincide con el lockfile`);
    const age = now - Date.parse(record.first);
    if (Number.isNaN(age) || age < MIN_PACKAGE_AGE_DAYS * DAY) problems.push(`${name}: la primera versión tiene menos de 30 días`);
    if (!licenses.has(record.license)) problems.push(`${name}: licencia ${record.license} fuera de la allowlist`);
  }
  return problems;
}

export function versionOfPin(pin) {
  const at = String(pin).lastIndexOf("@");
  return at > 0 ? pin.slice(at + 1) : "";
}

export function isStrictSemver(version) {
  if (typeof version !== "string" || version.length === 0) return false;
  if (version.includes("/") || version.includes("..") || version.includes("%") || /\s/.test(version)) return false;
  return STRICT_SEMVER.test(version);
}

export function versionRegistryUrl(name, version) {
  if (!isStrictSemver(version)) return null;
  return `https://registry.npmjs.org/${encodeURIComponent(name)}/${encodeURIComponent(version)}`;
}

function realPathOrNull(path) {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

export function cacheDirIsExternal(cacheDir, root) {
  if (!cacheDir) return false;
  const worktree = realPathOrNull(root);
  if (!worktree) return false;
  const cachePath = existsSync(cacheDir) ? realPathOrNull(cacheDir) : resolve(cacheDir);
  if (!cachePath) return false;
  return cachePath !== worktree && !cachePath.startsWith(worktree + sep);
}

export function trackedRegistryCache(root) {
  try {
    const listed = execFileSync("git", ["ls-files", "--", REGISTRY_CACHE_REL], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return listed.trim().length > 0;
  } catch {
    return false;
  }
}

export function registryCacheFile(cacheDir, entry) {
  return cacheFile(cacheDir, entry.name, entry.version, entry.integrity);
}

function cacheFile(cacheDir, name, version, integrity) {
  const safeIntegrity = String(integrity).replace(/[^A-Za-z0-9]/g, "_");
  return join(cacheDir, `${name.replace("/", "__")}@${version}@${safeIntegrity}.json`);
}

export function cachedRecordIsValid(record, entry) {
  if (!record || typeof record !== "object") return false;
  if (record.responded !== true) return false;
  if (record.name !== entry.name || record.version !== entry.version) return false;
  if (typeof record.publishedVersion !== "string" || record.publishedVersion !== entry.version) return false;
  if (typeof record.license !== "string" || record.license.length === 0) return false;
  if (typeof record.first !== "string" || record.first.length === 0) return false;
  if (typeof record.integrity !== "string" || record.integrity !== entry.integrity) return false;
  if (typeof record.publishedIntegrity !== "string" || record.publishedIntegrity !== entry.integrity) return false;
  return true;
}

export function readExternalCache(cacheDir, root, entry) {
  if (!cacheDirIsExternal(cacheDir, root)) return null;
  const file = registryCacheFile(cacheDir, entry);
  if (!existsSync(file)) return null;
  try {
    const record = JSON.parse(readFileSync(file, "utf8"));
    if (!cachedRecordIsValid(record, entry)) return null;
    return {
      responded: true,
      name: entry.name,
      version: entry.version,
      publishedVersion: record.publishedVersion,
      integrity: entry.integrity,
      publishedIntegrity: record.publishedIntegrity,
      first: record.first,
      license: record.license,
      integrityMismatch: record.publishedIntegrity !== entry.integrity,
    };
  } catch {
    return null;
  }
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (response.status === HTTP_NOT_FOUND) return { missing: true };
    if (!response.ok) return { failed: true };
    return { payload: await response.json() };
  } catch {
    return { failed: true };
  } finally {
    clearTimeout(timer);
  }
}

function firstPublished(payload) {
  const stamps = Object.entries(payload.time ?? {}).filter(([key]) => key !== "created" && key !== "modified");
  return stamps.map(([, value]) => value).sort()[0];
}

async function lookup(entry, root, cacheDir) {
  if (!isStrictSemver(entry.version)) return { responded: true, invalidVersion: true, license: "" };
  if (!entry.integrity) return { responded: true, missingIntegrity: true, license: "" };
  const cached = readExternalCache(cacheDir, root, entry);
  if (cached) return cached;
  const versionUrl = versionRegistryUrl(entry.name, entry.version);
  if (!versionUrl) return { responded: true, invalidVersion: true, license: "" };
  const versionDoc = await fetchJson(versionUrl);
  if (versionDoc.missing) return { responded: true, missing: true };
  if (versionDoc.failed || !versionDoc.payload) return { responded: false };
  const publishedVersion = String(versionDoc.payload.version ?? "");
  if (publishedVersion !== entry.version) {
    return { responded: true, versionMismatch: true, publishedVersion, integrity: entry.integrity, license: "" };
  }
  const packument = await fetchJson(`https://registry.npmjs.org/${encodeURIComponent(entry.name)}`);
  if (packument.failed || !packument.payload) return { responded: false };
  const license = String(versionDoc.payload.license ?? "");
  const publishedIntegrity = String(versionDoc.payload.dist?.integrity ?? "");
  const record = {
    responded: true,
    name: entry.name,
    version: entry.version,
    publishedVersion,
    integrity: entry.integrity,
    first: firstPublished(packument.payload),
    license,
    publishedIntegrity,
    integrityMismatch: publishedIntegrity !== entry.integrity,
  };
  if (cacheDirIsExternal(cacheDir, root)) {
    const file = registryCacheFile(cacheDir, entry);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(record));
  }
  return record;
}

function selfTest() {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const licenses = allowedLicenses(root);
  const now = Date.parse("2026-11-27T00:00:00.000Z");
  const registry = {
    young: { responded: true, first: "2026-11-10T00:00:00.000Z", license: "MIT" },
    gone: undefined,
    quiet: { responded: false },
    copyleft: { responded: true, first: "2020-01-01T00:00:00.000Z", license: "GPL-3.0" },
    ready: { responded: true, first: "2020-01-01T00:00:00.000Z", license: "MIT" },
  };
  const added = packageNames("packages:\n  ready@1.0.0:\n  young@1.0.0:\n").difference?.(
    packageNames("packages:\n  ready@1.0.0:\n"),
  );
  const fresh = [...(added ?? ["young"])];
  const young = review(fresh.length ? fresh : ["young"], registry, licenses, now, "");
  const missing = review(["gone"], registry, licenses, now, "");
  const silent = review(["quiet"], registry, licenses, now, "");
  const license = review(["copyleft"], registry, licenses, now, "");
  const excused = review(["copyleft"], registry, licenses, now, "## Excepciones de gates\ncopyleft\n");
  const fine = review(["ready"], registry, licenses, now, "");
  const pin = uniquePins(packageEntries("packages:\n  left-pad@1.2.3:\n    resolution: {integrity: sha512-aaa}\n\nsnapshots:\n  left-pad@1.2.3:\n    dependencies:\n      x: 1.0.0\n"))[0];
  const pinned = review(
    ["left-pad@1.2.3"],
    { "left-pad@1.2.3": { responded: true, first: "2020-01-01T00:00:00.000Z", license: "GPL-3.0", version: pin.version, integrity: pin.integrity, publishedIntegrity: pin.integrity, publishedVersion: pin.version } },
    licenses,
    now,
    "",
  );
  const inside = readExternalCache(join(root, REGISTRY_CACHE_REL), root, {
    name: "left-pad",
    version: "1.0.0",
    integrity: "sha512-aaa",
  });
  if (
    young.length !== 1 ||
    missing.length !== 1 ||
    silent.length !== 1 ||
    license.length !== 1 ||
    excused.length !== 0 ||
    fine.length !== 0 ||
    pin?.version !== "1.2.3" ||
    pin?.integrity !== "sha512-aaa" ||
    pinned.length !== 1 ||
    inside !== null ||
    versionRegistryUrl("@scope/left-pad", "1.2.3") !== "https://registry.npmjs.org/%40scope%2Fleft-pad/1.2.3" ||
    versionRegistryUrl("node-ipc", "9.1.1/../latest") !== null ||
    isStrictSemver("9.1.1/../latest") ||
    trackedRegistryCache(root)
  ) {
    console.error({ young, missing, silent, license, excused, fine, pin, pinned, inside });
    process.exit(1);
  }
  console.log("check-new-deps self-test ok");
}

async function live() {
  if (trackedRegistryCache(process.cwd())) {
    console.error("check-new-deps: la caché del registro está versionada");
    process.exit(1);
  }
  const baseArg = process.argv.indexOf("--base");
  const base = baseArg === -1 ? `origin/${process.env.GITHUB_BASE_REF ?? "master"}` : process.argv[baseArg + 1];
  let previous = "";
  try {
    const merge = execFileSync("git", ["merge-base", "HEAD", base], { encoding: "utf8" }).trim();
    previous = execFileSync("git", ["show", `${merge}:pnpm-lock.yaml`], { encoding: "utf8" });
  } catch {
    console.error("check-new-deps: no pude leer pnpm-lock.yaml en el merge-base");
    process.exit(1);
  }
  const head = readFileSync("pnpm-lock.yaml", "utf8");
  const previousPins = new Set(packageEntries(previous).map((entry) => `${entry.name}@${entry.version}`));
  const novel = uniquePins(packageEntries(head)).filter((entry) => !previousPins.has(`${entry.name}@${entry.version}`));
  const registry = {};
  const cacheDir = process.env.NPM_REGISTRY_CACHE ?? "";
  for (const entry of novel) {
    const key = `${entry.name}@${entry.version}`;
    const record = await lookup(entry, process.cwd(), cacheDir);
    registry[key] = record.missing ? undefined : record;
  }
  const problems = review(
    novel.map((entry) => `${entry.name}@${entry.version}`),
    registry,
    allowedLicenses(process.cwd()),
    Date.now(),
    process.env.PR_BODY ?? "",
  );
  if (problems.length) {
    for (const line of problems) console.error(`check-new-deps: ${line}`);
    process.exit(1);
  }
  console.log(`check-new-deps ok (${novel.length} nuevos)`);
}

if (process.argv.includes("--self-test")) selfTest();
else if (process.argv[1]?.endsWith("check-new-deps.mjs")) live();
