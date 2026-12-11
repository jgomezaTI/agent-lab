import { createHash } from "node:crypto";
import { isValidToolName } from "@agentlab/contracts/catalog";
import { GOLDEN_WRAPPER_SHA256, type GateFinding } from "@agentlab/contracts/mcp-factory";
import ts from "typescript";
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

const UPSTREAM_CALL = "upstreamFetch";
const SAFE_METHODS: readonly string[] = ["GET", "HEAD"];
const DYNAMIC_METHOD = "<dynamic>";

/** sha256 of a wrapper source with LF line endings (a checkout with CRLF still matches). */
export function wrapperDigest(content: string): string {
  return createHash("sha256").update(content.replaceAll("\r\n", "\n"), "utf8").digest("hex");
}

function propertyName(node: ts.ObjectLiteralElementLike): string | null {
  if (!ts.isPropertyAssignment(node)) return null;
  return ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) ? node.name.text : DYNAMIC_METHOD;
}

/** HTTP method of one `upstreamFetch(path, init)` call; anything not a literal is dynamic. */
function callMethod(init: ts.Expression | undefined): string {
  if (init === undefined) return "GET";
  if (!ts.isObjectLiteralExpression(init)) return DYNAMIC_METHOD;
  if (init.properties.some((item) => !ts.isPropertyAssignment(item) && !ts.isShorthandPropertyAssignment(item))) return DYNAMIC_METHOD;
  const method = init.properties.find((item) => propertyName(item) === "method" || (ts.isShorthandPropertyAssignment(item) && item.name.text === "method"));
  if (method === undefined) return "GET";
  if (!ts.isPropertyAssignment(method) || !ts.isStringLiteralLike(method.initializer)) return DYNAMIC_METHOD;
  return method.initializer.text.toUpperCase();
}

function isUpstreamReference(node: ts.Node): node is ts.PropertyAccessExpression | ts.ElementAccessExpression {
  if (ts.isPropertyAccessExpression(node)) return node.name.text === UPSTREAM_CALL;
  return ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && node.argumentExpression.text === UPSTREAM_CALL;
}

/** The call whose callee is exactly this reference, or null when it is used as a value. */
function directCall(node: ts.Node): ts.CallExpression | null {
  return ts.isCallExpression(node.parent) && node.parent.expression === node ? node.parent : null;
}

function isUpstreamBinding(node: ts.Node): boolean {
  return ts.isBindingElement(node) && [node.propertyName, node.name].some((key) => key !== undefined && ts.isIdentifier(key) && key.text === UPSTREAM_CALL);
}

/**
 * Methods of every `*.upstreamFetch(...)` call of a tool source. A reference that is not a direct call
 * (alias, destructuring, `.call`, `.apply`, `.bind`, passing it as a value) hides its method: `<dynamic>`.
 */
export function upstreamMethods(content: string): string[] {
  const source = ts.createSourceFile("tool.ts", content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const methods: string[] = [];
  const visit = (node: ts.Node): void => {
    if (isUpstreamReference(node)) {
      const call = directCall(node);
      methods.push(call === null ? DYNAMIC_METHOD : callMethod(call.arguments[1]));
    } else if (isUpstreamBinding(node)) {
      methods.push(DYNAMIC_METHOD);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return methods;
}

function writeContractOk(content: string): boolean {
  return /\bBaseWriteFieldsSchema\b/.test(content) && /if\s*\(\s*input\.dryRun\s*\)/.test(content) && /\bidempotencyId\b/.test(content);
}

/**
 * MAS MCP contract (MCP-001..MCP-010) for the generated tool file, on top of 014 `contractChecks()`.
 * MCP-009: the repository wrapper is not the golden one. MCP-010: a read_only tool sends a non-GET or hides the method behind an alias.
 */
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
  add(input.wrapperSha256 !== GOLDEN_WRAPPER_SHA256, "MCP-009");
  add(input.riskTier === "read_only" && upstreamMethods(content).some((method) => !SAFE_METHODS.includes(method)), "MCP-010");
  return found;
}
