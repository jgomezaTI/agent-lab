/**
 * Locates the repo's golden MCP templates (`templates/mcp-mas-secure-tool`).
 *
 * A fixed `../../../../../` path breaks when the specs run from a copy of the API that sits
 * deeper than `apps/api` (for example the Stryker sandbox `apps/api/.stryker-tmp/sandbox-*`),
 * so this walks up from the caller until the templates directory exists.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const TEMPLATES = join("templates", "mcp-mas-secure-tool");

/** Directory URL (with trailing slash) of `templates/mcp-mas-secure-tool`, resolved from `from` (pass `import.meta.url`). */
export function mcpTemplatesUrl(from: string | URL): URL {
  let dir = dirname(fileURLToPath(from));
  for (;;) {
    const candidate = join(dir, TEMPLATES);
    if (existsSync(candidate)) {
      const url = pathToFileURL(candidate);
      url.pathname += "/";
      return url;
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`${TEMPLATES} not found above ${fileURLToPath(from)}`);
    dir = parent;
  }
}
