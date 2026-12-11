/* eslint-disable sonarjs/no-duplicate-string -- fixture paths and rule codes repeat on purpose so each case reads standalone */
import { MAX_DIFF_LENGTH, type GateRule } from "@agentlab/contracts/mcp-factory";
import { describe, expect, it } from "vitest";
import { diffScopeFindings, isForbiddenPath, MAX_CHANGED_FILES, MAX_CHANGED_LINES } from "./diff-scope.guard.js";
import type { GateFile, GateInput } from "./gates.token.js";

function file(path: string, extra: Partial<GateFile> = {}): GateFile {
  return { path, changeType: "modified", isBinary: false, isSpecialMode: false, linesAdded: 1, linesRemoved: 1, content: "x", addedLines: ["x"], ...extra };
}

function product(files: GateFile[], overrides: Partial<GateInput> = {}): GateInput {
  return {
    mode: "product_repo_change",
    toolName: null,
    riskTier: "write_reversible",
    files,
    diffLength: 100,
    repoFiles: new Set(),
    allowedPaths: ["src/", "Config/"],
    forbiddenPaths: ["Config/", "sql/", "Vendor/"],
    ...overrides,
  };
}

const rules = (input: GateInput): GateRule[] => diffScopeFindings(input).map((item) => item.rule);

describe("015/AC-05 DiffScopeGuard rejects out-of-scope patches", () => {
  // covers: AC-05
  it.each([
    ["Config/database.php", "SCOPE-002"],
    ["config/database.php", "SCOPE-002"],
    ["sql/001_drop.sql", "SCOPE-002"],
    ["Vendor/lib/a.php", "SCOPE-002"],
    [".env.local", "SCOPE-002"],
    ["src/.env", "SCOPE-002"],
    [".github/workflows/ci.yml", "SCOPE-002"],
    [".git/config", "SCOPE-002"],
    ["composer.lock", "SCOPE-002"],
    ["src/../Config/a.php", "SCOPE-002"],
    ["lib/other.php", "SCOPE-001"],
  ] as const)("AC-05 %s -> %s (forbidden wins over allowed)", (path, rule) => {
    expect(rules(product([file(path)]))).toEqual([rule]);
  });

  it("AC-05 an allowed modification has no findings", () => {
    expect(rules(product([file("src/Controller/Users.php")]))).toEqual([]);
  });

  it("AC-05 deletions, renames, binaries, symlinks and mode changes are refused", () => {
    expect(rules(product([file("src/a.php", { changeType: "deleted" })]))).toEqual(["SCOPE-003"]);
    expect(rules(product([file("src/a.php", { changeType: "other" })]))).toEqual(["SCOPE-003"]);
    expect(rules(product([file("src/logo.png", { isBinary: true, content: null })]))).toEqual(["SCOPE-004"]);
    expect(rules(product([file("src/link", { isSpecialMode: true })]))).toEqual(["SCOPE-004"]);
  });

  it("AC-05 size caps: files, changed lines and diff bytes", () => {
    const many = Array.from({ length: MAX_CHANGED_FILES + 1 }, (_, index) => file(`src/f${String(index)}.php`));
    expect(rules(product(many))).toEqual(["SCOPE-005"]);
    expect(rules(product([file("src/a.php", { linesAdded: MAX_CHANGED_LINES })]))).toEqual(["SCOPE-006"]);
    expect(rules(product([file("src/a.php")], { diffLength: MAX_DIFF_LENGTH + 1 }))).toEqual(["SCOPE-006"]);
  });

  it("AC-05 product mode needs allowedPaths and at least one change", () => {
    expect(rules(product([file("src/a.php")], { allowedPaths: [] }))).toEqual(["SCOPE-007", "SCOPE-001"]);
    expect(rules(product([]))).toEqual(["SCOPE-008"]);
  });

  it("AC-05 mcp mode only touches tools/custom/<tool>.ts and its spec", () => {
    const mcp = (files: GateFile[]): GateInput => product(files, { mode: "mcp_custom_tool", toolName: "moodle_a_b", allowedPaths: [] });
    expect(rules(mcp([file("tools/custom/moodle_a_b.ts"), file("tools/custom/moodle_a_b.test.ts")]))).toEqual([]);
    expect(rules(mcp([file("tools/custom/moodle_a_b.ts"), file("tools/index.ts")]))).toEqual(["SCOPE-001"]);
    expect(rules(mcp([file("tools/custom/moodle_a_b.spec.ts")]))).toEqual(["SCOPE-008"]);
    expect(rules(mcp([file("tools/custom/moodle_a_b.ts", { content: null })]))).toEqual(["SCOPE-008"]);
  });

  it("AC-05 isForbiddenPath rejects absolute and empty segments", () => {
    expect(isForbiddenPath("/etc/passwd", [])).toBe(true);
    expect(isForbiddenPath("src//a.ts", [])).toBe(true);
    expect(isForbiddenPath("node_modules/x/index.js", [])).toBe(true);
    expect(isForbiddenPath("src/app.ts", ["sql"])).toBe(false);
  });
});
