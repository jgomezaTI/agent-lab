import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TsVerifier } from "./ts-verifier.service.js";
import { mcpTemplatesUrl } from "../../../test/support/mcp-templates.js";

const TEMPLATES = mcpTemplatesUrl(import.meta.url);
const MAIN = "tools/custom/moodle_usuarios_listar.ts";

function clientRepo(tool: string): string {
  const dir = mkdtempSync(join(tmpdir(), "agentlab-unit-verify-"));
  mkdirSync(join(dir, "tools/custom"), { recursive: true });
  copyFileSync(new URL("secure-tool-wrapper.ts", TEMPLATES), join(dir, "tools/secure-tool-wrapper.ts"));
  writeFileSync(join(dir, MAIN), tool);
  return dir;
}

const READ = readFileSync(new URL("example-read-tool.template.ts", TEMPLATES), "utf8")
  .replace('from "./secure-tool-wrapper"', 'from "../secure-tool-wrapper"')
  .replace("plataforma_recurso_listar", "moodle_usuarios_listar");

describe("015/AC-01 in-process type check of the generated tool", () => {
  // covers: AC-01
  it("AC-01 the golden read tool type-checks against the repository wrapper", async () => {
    await expect(new TsVerifier().verify(clientRepo(READ), [MAIN])).resolves.toBe("passed");
  }, 60_000);

  it("AC-01 a type error in the generated tool fails VERIFY-001", async () => {
    const broken = READ.replace("page: input.page,", "page: input.missingField.toFixed(),");
    await expect(new TsVerifier().verify(clientRepo(broken), [MAIN])).resolves.toBe("failed");
  }, 60_000);

  it("015/M5 the check runs in a child process, so the event loop keeps ticking", async () => {
    let ticks = 0;
    const timer = setInterval(() => (ticks += 1), 5);
    const dir = clientRepo(READ);
    await new TsVerifier().verify(dir, [MAIN]);
    clearInterval(timer);
    expect(ticks).toBeGreaterThan(3);
    expect(readdirSync(dir).sort()).toEqual(["tools"]);
  }, 60_000);
});
