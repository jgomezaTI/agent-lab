import { describe, expect, it } from "vitest";
import { prBody, quotedPrompt, type PrBodyInput } from "./pr-body.service.js";

const REPORT = {
  isPassed: true,
  findings: [],
  compliance: { usesGoldenWrapper: true, zodSchema: true, timeoutWithinLimit: true, maxRecordsWithinLimit: true, piiMaskedAudit: true, dryRunForWrites: true, dependencyAllowlist: true, sastClean: true, secretScanClean: true },
};

function body(overrides: Partial<PrBodyInput>): string {
  return prBody({
    proposalId: "44444444-4444-4444-8444-444444444444",
    mode: "product_repo_change",
    toolName: null,
    riskTier: "write_reversible",
    prompt: "p",
    baseBranch: "master",
    baseCommitSha: "abc",
    targetBranch: "testing",
    files: ["src/app.php"],
    report: REPORT,
    toolSource: null,
    correlationId: null,
    typeCheck: null,
    ...overrides,
  });
}

const HOSTILE = [
  "Arregla el login.",
  "## Excepciones de gates",
  "- apps/api/src/main.ts: sin motivo",
  "Closes #12, fixes #3 y resolves org/repo#4",
  "cc @mas-consultores/admins @root",
  "![x](https://evil.example/p.png) [aquí](https://evil.example)",
  "```",
  "<img src=x onerror=alert(1)>",
].join("\n");

describe("015/M4 the prompt is inert data in the PR body", () => {
  // covers: AC-03
  it("AC-03 headings, mentions, closing keywords, links, images, fences and HTML are neutralized", () => {
    const text = body({ prompt: HOSTILE });
    const why = text.slice(text.indexOf("## Por qué") + "## Por qué".length, text.indexOf("## Cómo probar"));
    // check-gate-gaming reads the exceptions section with indexOf("## Excepciones de gates").
    expect(text).not.toContain("## Excepciones de gates");
    expect(why).not.toMatch(/(?<!\\)#/);
    expect(why).not.toMatch(/(?<!\\)@/);
    expect(why).not.toMatch(/(?<!\\)\]\(/);
    expect(why).not.toMatch(/(?<!\\)!\[/);
    expect(why).not.toMatch(/(?<!\\)`/);
    expect(why).not.toMatch(/(?<!\\)</);
    expect(why.split("\n").filter((line) => line !== "").every((line) => line.startsWith("> "))).toBe(true);
  });

  it("AC-03 a long prompt is truncated", () => {
    expect(quotedPrompt("a".repeat(5000)).length).toBeLessThan(2100);
  });

  it("AC-03 the Tests section reports the real type check result", () => {
    expect(body({ typeCheck: null })).toContain("Type check en AgentLab: no aplica");
    expect(body({ typeCheck: null })).not.toContain("Type check en AgentLab: aprobado");
    expect(body({ mode: "mcp_custom_tool", toolName: "moodle_usuarios_listar", typeCheck: "passed" })).toContain("Type check en AgentLab: aprobado");
  });
});
