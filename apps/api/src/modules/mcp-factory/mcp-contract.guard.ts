import { isValidToolName } from "@agentlab/contracts/catalog";
import type { GateFinding } from "@agentlab/contracts/mcp-factory";
import { contractChecks, declaredString } from "../repo-scanner/index.js";
import { finding, type GateInput } from "./gates.token.js";

const MAX_RECORDS = 50;
/** Same naming rule as the golden wrapper (`MAS_TOOL_NAME_REGEX`). */
const WRAPPER_NAME = /^[a-z][a-z0-9]*_[a-z][a-z0-9]*_[a-z][a-z0-9_]*$/;
const WRAPPER_IMPORT = /from\s+["']\.\.\/secure-tool-wrapper(?:\.js)?["']/;
const PII_KEYS = /\b(?:rut|email|correo|password|passwd|token|authorization)\b/i;
const LOGGER_CALL = /\.(?:info|warn|error|debug|trace|fatal)\s*\(([^)]*)\)/g;
const ARRAY_CALL = /\.array\s*\(/;
const LIST_LINE = /\.array\s*\(|\b(?:limit|pageSize|perPage|per_page|maxItems)\b/;

function numericCaps(line: string): number[] {
  return [...line.matchAll(/\.max\(\s*([0-9_]+)\s*\)/g)].map((match) => Number((match[1] ?? "0").replaceAll("_", "")));
}

/** Every list/limit cap is <= 50, and a list output has at least one cap. */
function recordsCapped(content: string): boolean {
  const lines = content.split("\n").filter((line) => LIST_LINE.test(line));
  if (lines.some((line) => numericCaps(line).some((cap) => cap > MAX_RECORDS))) return false;
  if (!ARRAY_CALL.test(content)) return true;
  return /\.max\(\s*MAX_RECORDS_PER_CALL\s*\)/.test(content) || numericCaps(content).some((cap) => cap <= MAX_RECORDS);
}

/** A logger call (pino) whose arguments name a PII field logs it unmasked; the wrapper already audits. */
function logsPii(content: string): boolean {
  return [...content.matchAll(LOGGER_CALL)].some((match) => PII_KEYS.test(match[1] ?? ""));
}

function writeContractOk(content: string): boolean {
  return /\bBaseWriteFieldsSchema\b/.test(content) && /if\s*\(\s*input\.dryRun\s*\)/.test(content) && /\bidempotencyId\b/.test(content);
}

/** MAS MCP contract (MCP-001..MCP-008) for the generated tool file, on top of 014 `contractChecks()`. */
export function contractFindings(input: GateInput, content: string, path: string): GateFinding[] {
  const checks = contractChecks(content);
  const found: GateFinding[] = [];
  const add = (isBroken: boolean, rule: Parameters<typeof finding>[0]): void => {
    if (isBroken) found.push(finding(rule, "contract", path));
  };
  add(!checks.usesGoldenWrapper || !WRAPPER_IMPORT.test(content), "MCP-001");
  add(!checks.zodSchema, "MCP-002");
  add(!checks.timeoutWithinLimit, "MCP-003");
  add(!checks.maxRecordsWithinLimit || !recordsCapped(content), "MCP-004");
  add(!checks.piiMaskedAudit || logsPii(content), "MCP-005");
  add(input.riskTier !== "read_only" && (!checks.dryRunForWrites || !writeContractOk(content)), "MCP-006");
  const name = declaredString(content, "name");
  add(name !== input.toolName || name === null || !isValidToolName(name) || !WRAPPER_NAME.test(name), "MCP-007");
  add(declaredString(content, "riskTier") !== input.riskTier, "MCP-008");
  return found;
}
