import type { GateFinding, GateRule } from "@agentlab/contracts/mcp-factory";
import { sastFindings, secretFindings } from "../repo-scanner/index.js";
import { finding, type GateFile, type GateInput } from "./gates.token.js";

const SAST_RULE_BY_ID: Readonly<Record<string, GateRule>> = { exec: "SAST-001", io: "SAST-002", sql: "SAST-003", url: "SAST-003" };
/** Product patches: shell execution (PHP, Node, Python) on added lines. Method calls (`.exec(`, `->exec(`, `::exec(`) are not shell calls. */
const SHELL_EXECUTION = /(?<![.\w$>:])(?:shell_exec|passthru|proc_open|popen|pcntl_exec|system|exec)\s*\(|child_process|subprocess\.|os\.system/;
/** Destructive SQL on added lines: DROP/TRUNCATE, ALTER ... DROP, or DELETE without WHERE on the same line. */
const DESTRUCTIVE_SQL = /\b(?:DROP\s+(?:TABLE|DATABASE|SCHEMA|COLUMN)|TRUNCATE\b|ALTER\s+TABLE\s+\S+\s+DROP)\b|\bDELETE\s+FROM\s+(?![^;\n]*\bWHERE\b)/i;

function toolFileFindings(file: GateFile, content: string): GateFinding[] {
  const rules = new Set(sastFindings(content).map((id) => SAST_RULE_BY_ID[id] ?? "SAST-001"));
  const found = [...rules].map((rule) => finding(rule, "sast", file.path));
  if (secretFindings(content) > 0) found.push(finding("SECRET-001", "secret", file.path));
  return found;
}

function patchFindings(file: GateFile): GateFinding[] {
  const added = file.addedLines.join("\n");
  const found: GateFinding[] = [];
  if (SHELL_EXECUTION.test(added)) found.push(finding("SAST-001", "sast", file.path));
  if (DESTRUCTIVE_SQL.test(added)) found.push(finding("SAST-003", "sast", file.path));
  if (secretFindings(added) > 0) found.push(finding("SECRET-001", "secret", file.path));
  return found;
}

/** SAST + hardcoded secret scan: full TS sources for generated tools, added lines for product patches. */
export function contentFindings(input: GateInput): GateFinding[] {
  return input.files.flatMap((file) => {
    if (input.mode === "mcp_custom_tool" && file.content !== null && file.path.endsWith(".ts")) return toolFileFindings(file, file.content);
    return patchFindings(file);
  });
}

/** True when free text (prompt, PR body) carries a credential. */
export function hasCredential(text: string): boolean {
  return secretFindings(text) > 0;
}
