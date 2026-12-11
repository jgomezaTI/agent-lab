/* eslint-disable sonarjs/no-duplicate-string -- fixture paths and rule codes repeat on purpose so each case reads standalone */
import { readFileSync } from "node:fs";
import type { RiskTier } from "@agentlab/contracts/catalog";
import type { GateRule } from "@agentlab/contracts/mcp-factory";
import { describe, expect, it } from "vitest";
import { contentFindings, hasCredential } from "./content-scan.guard.js";
import { importSpecifiers } from "./dependency-allowlist.guard.js";
import { gateAuditEvents, runGates } from "./gate-pipeline.service.js";
import type { GateFile, GateInput } from "./gates.token.js";

const TOOL = "moodle_usuarios_listar";
const WRITE_TOOL = "moodle_usuarios_actualizar";
const TEMPLATES = new URL("../../../../../templates/mcp-mas-secure-tool/", import.meta.url);

/** Golden template examples, rewritten as a client repo tool (`tools/custom/<tool>.ts`). */
function goldenTool(kind: "read" | "write"): string {
  const source = readFileSync(new URL(`example-${kind}-tool.template.ts`, TEMPLATES), "utf8");
  return source
    .replace('from "./secure-tool-wrapper"', 'from "../secure-tool-wrapper"')
    .replace("plataforma_recurso_listar", TOOL)
    .replace("plataforma_recurso_actualizar", WRITE_TOOL);
}

function gateFile(path: string, content: string | null, extra: Partial<GateFile> = {}): GateFile {
  const lines = (content ?? "").split("\n");
  return { path, changeType: "added", isBinary: false, isSpecialMode: false, linesAdded: lines.length, linesRemoved: 0, content, addedLines: lines, ...extra };
}

function toolInput(content: string, overrides: Partial<GateInput> = {}): GateInput {
  const toolName = overrides.toolName ?? TOOL;
  return {
    mode: "mcp_custom_tool",
    toolName,
    riskTier: "read_only",
    files: [gateFile(`tools/custom/${toolName}.ts`, content)],
    diffLength: content.length,
    repoFiles: new Set(["tools/secure-tool-wrapper.ts"]),
    allowedPaths: [],
    forbiddenPaths: [],
    ...overrides,
  };
}

function rules(content: string, overrides: Partial<GateInput> = {}): GateRule[] {
  return runGates(toolInput(content, overrides), "passed").findings.map((item) => item.rule);
}

const READ = goldenTool("read");
const WRITE = goldenTool("write");
const leakedPat = ["gh", "p_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("");

describe("015/AC-01 golden tools pass the MAS MCP Contract Guard", () => {
  // covers: AC-01
  it("AC-01 a read-only tool from the golden template passes every gate", () => {
    const report = runGates(toolInput(READ), "passed");
    expect(report.findings).toEqual([]);
    expect(report.isPassed).toBe(true);
    expect(Object.values(report.compliance).every(Boolean)).toBe(true);
  });

  it("AC-01 a write tool with BaseWriteFieldsSchema and a dryRun branch passes", () => {
    const report = runGates(toolInput(WRITE, { toolName: WRITE_TOOL, riskTier: "write_reversible" }), "passed");
    expect(report.findings).toEqual([]);
  });

  it("AC-01 a co-located node:test spec may import node:test and node:assert", () => {
    const spec = 'import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { x } from "./moodle_usuarios_listar";\ntest("x", () => assert.ok(x));\n';
    const input = toolInput(READ);
    const report = runGates({ ...input, files: [...input.files, gateFile(`tools/custom/${TOOL}.spec.ts`, spec)] }, "passed");
    expect(report.findings).toEqual([]);
  });
});

const CONTRACT_CASES: readonly { name: string; content: string; rule: GateRule; riskTier?: RiskTier; toolName?: string }[] = [
  { name: "no golden wrapper import", content: READ.replace('from "../secure-tool-wrapper"', 'from "../wrapper-copy"'), rule: "MCP-001" },
  { name: "missing Zod import", content: READ.replace('import { z } from "zod";', ""), rule: "MCP-002" },
  { name: "timeout above 10 s", content: READ.replace('riskTier: "read_only",', 'riskTier: "read_only",\n  timeoutMs: 30_000,'), rule: "MCP-003" },
  { name: "more than 50 records", content: READ.replace(".max(MAX_RECORDS_PER_CALL).default(20)", ".max(100).default(20)"), rule: "MCP-004" },
  { name: "array without a cap", content: READ.replaceAll(".max(MAX_RECORDS_PER_CALL)", ""), rule: "MCP-004" },
  { name: "PII masking disabled", content: READ.replace('riskTier: "read_only",', 'riskTier: "read_only",\n  maskPii: false,'), rule: "MCP-005" },
  { name: "unmasked PII in a logger call", content: READ.replace("const items =", "ctx.logger.info({ email: input.resourceFilter });\n    const items ="), rule: "MCP-005" },
  { name: "write tool without dryRun branch", content: WRITE.replace("if (input.dryRun) {", "if (input.ticketId === undefined) {"), rule: "MCP-006", riskTier: "write_reversible", toolName: WRITE_TOOL },
  { name: "declared name differs", content: READ.replace(TOOL, "moodle_usuarios_borrar"), rule: "MCP-007" },
  { name: "declared risk tier differs", content: READ, rule: "MCP-008", riskTier: "write_high_risk" },
];

describe("015/AC-02 contract violations are explicit rule codes", () => {
  // covers: AC-02
  it.each(CONTRACT_CASES)("AC-02 $name -> $rule", ({ content, rule, riskTier, toolName }) => {
    expect(rules(content, { riskTier: riskTier ?? "read_only", toolName: toolName ?? TOOL })).toContain(rule);
  });

  it("AC-02 a failed or unavailable type check blocks (fail closed)", () => {
    expect(runGates(toolInput(READ), "failed").findings.map((item) => item.rule)).toEqual(["VERIFY-001"]);
    expect(runGates(toolInput(READ), "unavailable").findings.map((item) => item.rule)).toEqual(["VERIFY-002"]);
    expect(runGates(toolInput(READ), "unavailable").isPassed).toBe(false);
  });
});

const SECURITY_CASES: readonly { name: string; content: string; rule: GateRule }[] = [
  { name: "slopsquatted package", content: `import leftPad from "left-pad-utilz";\n${READ}`, rule: "SCA-001" },
  { name: "dynamic import", content: READ.replace("const items =", "await import(input.resourceFilter);\n    const items ="), rule: "SCA-001" },
  { name: "require of an unlisted package", content: `const axiosLib = require("axioss");\n${READ}`, rule: "SCA-001" },
  { name: "child_process import", content: `import { exec } from "node:child_process";\n${READ}`, rule: "SCA-002" },
  { name: "fs import", content: `import { readFileSync } from "fs";\n${READ}`, rule: "SCA-002" },
  { name: "missing relative module", content: `import { helper } from "./helpers";\n${READ}`, rule: "SCA-003" },
  { name: "eval", content: READ.replace("const items =", "eval(input.resourceFilter);\n    const items ="), rule: "SAST-001" },
  { name: "new Function", content: READ.replace("const items =", "new Function(input.resourceFilter);\n    const items ="), rule: "SAST-001" },
  { name: "raw fetch bypassing ctx.upstreamFetch", content: READ.replace("const items =", 'await fetch("https://api.example.cl/x");\n    const items ='), rule: "SAST-002" },
  { name: "globalThis.fetch", content: READ.replace("const items =", 'await globalThis.fetch("https://api.example.cl/x");\n    const items ='), rule: "SAST-001" },
  { name: "fetch alias", content: READ.replace("const items =", 'const f = fetch;\n    await f("https://api.example.cl/x");\n    const items ='), rule: "SAST-002" },
  { name: "optional-call fetch", content: READ.replace("const items =", 'await fetch?.("https://api.example.cl/x");\n    const items ='), rule: "SAST-002" },
  { name: "Reflect.apply(fetch)", content: READ.replace("const items =", 'await Reflect.apply(fetch, undefined, ["https://api.example.cl/x"]);\n    const items ='), rule: "SAST-002" },
  { name: "Function(...)() without new", content: READ.replace("const items =", 'Function("return 1")();\n    const items ='), rule: "SAST-001" },
  { name: "optional-call eval", content: READ.replace("const items =", "eval?.(input.resourceFilter);\n    const items ="), rule: "SAST-001" },
  { name: "indirect (0, eval)()", content: READ.replace("const items =", "(0, eval)(input.resourceFilter);\n    const items ="), rule: "SAST-001" },
  { name: "process.getBuiltinModule", content: READ.replace("const items =", 'process.getBuiltinModule("child_" + "process");\n    const items ='), rule: "SAST-001" },
  { name: "process.env", content: READ.replace("const items =", "const home = process.env.HOME;\n    const items ="), rule: "SAST-001" },
  { name: "process.binding", content: READ.replace("const items =", 'process.binding("fs");\n    const items ='), rule: "SAST-001" },
  { name: "WebSocket", content: READ.replace("const items =", 'new WebSocket("wss://api.example.cl");\n    const items ='), rule: "SAST-002" },
  { name: "XMLHttpRequest", content: READ.replace("const items =", "new XMLHttpRequest();\n    const items ="), rule: "SAST-002" },
  { name: "EventSource", content: READ.replace("const items =", 'new EventSource("https://api.example.cl");\n    const items ='), rule: "SAST-002" },
  { name: "computed console access", content: READ.replace("const items =", 'console["log"](input);\n    const items ='), rule: "SAST-002" },
  { name: "require through module", content: READ.replace("const items =", 'module.require("fs");\n    const items ='), rule: "SAST-001" },
  { name: "constructor chain to Function", content: READ.replace("const items =", '({}).constructor.constructor("return 1")();\n    const items ='), rule: "SAST-001" },
  { name: "import.meta", content: READ.replace("const items =", "const here = import.meta.url;\n    const items ="), rule: "SAST-002" },
  { name: "ctx member other than upstreamFetch", content: READ.replace("const items =", "await ctx.rawRequest(input);\n    const items ="), rule: "SAST-002" },
  { name: "console.log", content: READ.replace("const items =", "console.log(input);\n    const items ="), rule: "SAST-002" },
  { name: "unencoded path segment", content: READ.replace('"/api/v1/resources"', "`/api/v1/resources/${input.resourceFilter}`"), rule: "SAST-003" },
  { name: "raw SQL concatenation", content: READ.replace("const items =", 'const sql = "SELECT * FROM users WHERE id = " + input.page;\n    const items ='), rule: "SAST-003" },
  { name: "hardcoded GitHub token", content: READ.replace("const items =", `const auth = "${leakedPat}";\n    const items =`), rule: "SECRET-001" },
  { name: "inline password", content: READ.replace("const items =", 'const creds = { password: "Sup3rS3cretValue!" };\n    const items ='), rule: "SECRET-001" },
];

describe("015/AC-08 AI-Code Security Gate (SCA, SAST, secrets)", () => {
  // covers: AC-08
  it.each(SECURITY_CASES)("AC-08 $name -> $rule", ({ content, rule }) => {
    expect(rules(content)).toContain(rule);
  });

  it("AC-08 a package.json edit is blocked as SCA-004 (and out of scope)", () => {
    const input = toolInput(READ);
    const found = runGates({ ...input, files: [...input.files, gateFile("package.json", '{"dependencies":{"x":"1"}}')] }, "passed").findings.map((item) => item.rule);
    expect(found).toEqual(expect.arrayContaining(["SCA-004", "SCOPE-002"]));
  });

  it("AC-08 a high-entropy literal counts as a credential", () => {
    const opaque = "Zq8rT2xV9mK4pL7wN1sB6yH3cF5gJ0dQ";
    expect(rules(READ.replace("const items =", `const k = "${opaque}";\n    const items =`))).toContain("SECRET-001");
    expect(hasCredential("Por favor lista los usuarios activos")).toBe(false);
    expect(hasCredential(`usa ${leakedPat}`)).toBe(true);
  });

  it("AC-08 import extraction covers export-from, import-equals and require", () => {
    const source = 'export { a } from "zod";\nimport fs = require("fs");\nconst p = require("pino");\nimport("x" + y);\n';
    expect(importSpecifiers("a.ts", source)).toEqual(["zod", "fs", "pino", "<dynamic>"]);
  });

  it("AC-08 each failing family maps to its audit key with counts only", () => {
    const report = runGates(toolInput(`import x from "evil-pkg";\n${READ.replace("const items =", "console.log(1);\n    const items =")}`), "failed");
    const events = gateAuditEvents(report);
    expect(events.map((event) => event.eventKey)).toEqual(["mcp_factory.contract_guard_failed", "mcp_factory.security_gate_failed"]);
    expect(events[1]?.metadata).toMatchObject({ sastFindingsCount: "1", blockedImports: "evil-pkg", credentialFindingsCount: "0" });
    expect(gateAuditEvents(runGates(toolInput(READ, { files: [] }), "passed"))[0]?.eventKey).toBe("mcp_factory.diff_scope_blocked");
  });
});

describe("015/AC-05 product patches: added lines are scanned", () => {
  // covers: AC-05
  const patch = (lines: string[]): GateInput => ({
    mode: "product_repo_change",
    toolName: null,
    riskTier: "write_reversible",
    files: [gateFile("src/app.php", lines.join("\n"), { changeType: "modified", addedLines: lines })],
    diffLength: 10,
    repoFiles: new Set(["src/app.php"]),
    allowedPaths: ["src/"],
    forbiddenPaths: [],
  });

  it("AC-05 shell execution, destructive SQL and credentials are blocked", () => {
    expect(contentFindings(patch(["shell_exec($cmd);"])).map((item) => item.rule)).toEqual(["SAST-001"]);
    expect(contentFindings(patch(["$db->query('DROP TABLE users');"])).map((item) => item.rule)).toEqual(["SAST-003"]);
    expect(contentFindings(patch(["DELETE FROM users;"])).map((item) => item.rule)).toEqual(["SAST-003"]);
    expect(contentFindings(patch([`$token = '${leakedPat}';`])).map((item) => item.rule)).toEqual(["SECRET-001"]);
  });

  it("AC-05 a clean modification passes; regex exec and scoped DELETE are not flagged", () => {
    const report = runGates(patch(["$re->exec($x);", "DELETE FROM users WHERE id = ?;"]), null);
    expect(report.findings).toEqual([]);
    expect(report.compliance.usesGoldenWrapper).toBe(false);
  });
});
