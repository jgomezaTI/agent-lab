import { RequestMethod, VersioningType, type INestApplication } from "@nestjs/common";

/** Global route prefix and default URI version: every route lives under `/api/v1`. */
const GLOBAL_PREFIX = "api";
const DEFAULT_VERSION = "1";

/** `McpModule` path. Change it here and the guards' bypass and the OAuth resource follow. */
export const MCP_ROUTE = "mcp";

/** Mount point of the MCP transport: prefix + URI version + `McpModule` path. */
export const MCP_PATH = `/${GLOBAL_PREFIX}/v${DEFAULT_VERSION}/${MCP_ROUTE}`;

/** Protected-resource identifier advertised to MCP clients (RFC 9728). */
export const MCP_RESOURCE = `http://127.0.0.1${MCP_PATH}`;

/** Builds the RFC 9728 protected-resource URL for a configured base origin. */
export function mcpResourceFor(baseUrl: string): string {
  const normalized = baseUrl.trim().replace(/\/+$/, "");
  return normalized === "" ? MCP_RESOURCE : `${normalized}${MCP_PATH}`;
}

/** Container probes live at the root (outside `/api` and unversioned): `/healthz` and `/readyz` (016 FR-007). */
const PROBE_ROUTES = ["healthz", "readyz"] as const;

/** Applies the prefix and versioning that `MCP_PATH` assumes (main.ts and the e2e harnesses). */
export function applyRouting(app: INestApplication): void {
  app.setGlobalPrefix(GLOBAL_PREFIX, { exclude: PROBE_ROUTES.map((path) => ({ path, method: RequestMethod.GET })) });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: DEFAULT_VERSION });
}
