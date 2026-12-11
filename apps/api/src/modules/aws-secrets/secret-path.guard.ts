import { createHash } from "node:crypto";

const ROOT = "agentlab";
/** Same grammar as customer slugs and secret names (014): lowercase words joined by `_` or `-`. */
const SEGMENT = /^[a-z0-9]+(?:[_-][a-z0-9]+)*$/;
const ENVIRONMENT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SECRET_REF_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Printable ASCII without space; `%` (encoded traversal) and `\` are rejected separately. */
const PRINTABLE = /^[\x21-\x7e]+$/;
const RELATIVE_SEGMENTS = 2;
const PREFIX_SEGMENTS = 4;
const HASH_CHARS = 16;

export interface SecretPathParts {
  readonly environment: string;
  readonly customerSlug: string;
  readonly name: string;
  readonly secretRefId: string;
}

/** `/agentlab/<env>/<customerSlug>/` with the trailing slash, so `enaex` never matches `enaex_brasil`. */
export function tenantPrefix(environment: string, customerSlug: string): string {
  return `/${ROOT}/${environment}/${customerSlug}/`;
}

/** True only for `/agentlab/<env>/<customerSlug>/<name>/<secretRefId>` with every segment in its grammar. */
function hasSafeCharacters(path: string): boolean {
  return PRINTABLE.test(path) && !path.includes("%") && !path.includes("\\");
}

export function isWithinPrefix(path: string, environment: string, customerSlug: string): boolean {
  if (!ENVIRONMENT.test(environment) || !SEGMENT.test(customerSlug) || !hasSafeCharacters(path)) return false;
  const prefix = tenantPrefix(environment, customerSlug);
  if (!path.startsWith(prefix)) return false;
  const rest = path.slice(prefix.length).split("/");
  return rest.length === RELATIVE_SEGMENTS && SEGMENT.test(rest[0] ?? "") && SECRET_REF_ID.test(rest[1] ?? "");
}

/** Server-derived path of one secret. Throws when a part would leave the tenant prefix. */
export function buildSecretPath(parts: SecretPathParts): string {
  const path = `${tenantPrefix(parts.environment, parts.customerSlug)}${parts.name}/${parts.secretRefId}`;
  if (!isWithinPrefix(path, parts.environment, parts.customerSlug)) throw new Error("secret_path_invalid");
  return path;
}

/** SHA-256 prefix of the first three segments of an attempted path: audit evidence without the path itself. */
export function attemptedPrefixFingerprint(path: string): string {
  const prefix = path.split("/").slice(0, PREFIX_SEGMENTS).join("/");
  return createHash("sha256").update(`agentlab-prefix:${prefix}`, "utf8").digest("hex").slice(0, HASH_CHARS);
}
