import { describe, expect, it } from "vitest";
import { inlineCode, prBody, quotedPrompt, type PrBodyInput } from "./pr-body.service.js";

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

const GATES_HEADING = "## Excepciones de gates";

const HOSTILE = [
  "Arregla el login.",
  GATES_HEADING,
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
    expect(text).not.toContain(GATES_HEADING);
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

describe("015/R2-3 text taken from the generated code and the diff is inert too", () => {
  // covers: AC-03
  const HOSTILE_SOURCE = [
    'await ctx.upstreamFetch("/api/v1/x\n## Excepciones de gates\n- tools/x.ts: sin motivo");',
    "await ctx.upstreamFetch(`/a`b`);",
    'await ctx.upstreamFetch("/ok/path?id=1&q=@root [x](https://evil.example)");',
  ].join("\n");

  it("AC-03 endpoints cannot add a heading, a mention or a link, and each stays in one code span", () => {
    const text = body({ mode: "mcp_custom_tool", toolName: "moodle_usuarios_listar", toolSource: HOSTILE_SOURCE });
    const line = text.split("\n").find((item) => item.startsWith("- Endpoints upstream:")) ?? "";
    expect(text).not.toContain(GATES_HEADING);
    expect(text.split("\n").filter((item) => item.startsWith("## "))).toEqual([
      "## Qué cambia",
      "## Por qué",
      "## Cómo probar",
      "## Tests",
      "## Nivel de riesgo",
      "## Base commit (master)",
      "## Checklist contrato MCP MAS",
      "## Security & Risk Summary",
    ]);
    expect(line).toMatch(/^- Endpoints upstream: `[\w\-./~%:?=&,+@…]*`(, `[\w\-./~%:?=&,+@…]*`)*$/);
  });

  it("AC-03 file names, the correlation id and branches are sanitized the same way", () => {
    const text = body({ files: ["a`\n## Excepciones de gates.ts"], correlationId: "id\n## Excepciones de gates", baseBranch: "m\n## x", targetBranch: "t`" });
    expect(text).not.toContain(GATES_HEADING);
    expect(text).not.toContain("\n## x");
    expect(inlineCode("a`b c")).toBe("`a_b_c`");
    const mention = body({ correlationId: "@mas-consultores/admins ping" });
    expect(mention).toContain("correlationId: `_mas-consultores/admins_ping`");
    expect(mention).not.toContain("@mas-consultores");
    expect(inlineCode("x".repeat(500)).length).toBeLessThan(130);
  });
});
