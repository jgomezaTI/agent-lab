import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TsVerifier } from "./ts-verifier.service.js";

const TEMPLATES = new URL("../../../../../templates/mcp-mas-secure-tool/", import.meta.url);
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
  it("AC-01 the golden read tool type-checks against the repository wrapper", () => {
    expect(new TsVerifier().verify(clientRepo(READ), [MAIN])).toBe("passed");
  }, 60_000);

  it("AC-01 a type error in the generated tool fails VERIFY-001", () => {
    const broken = READ.replace("page: input.page,", "page: input.missingField.toFixed(),");
    expect(new TsVerifier().verify(clientRepo(broken), [MAIN])).toBe("failed");
  }, 60_000);
});
