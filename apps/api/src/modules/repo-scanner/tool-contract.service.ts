import { Injectable } from "@nestjs/common";
import ts from "typescript";
import { isValidToolName, RISK_TIERS, type ContractCheckKey, type RiskTier, type ToolCategory } from "@agentlab/contracts/catalog";
import type { DiscoveredTool } from "../mcp-catalog/index.js";
import type { IndexedFile } from "./repo-index.service.js";

const TOOL_FILE = /^tools\/(core|custom)\/([A-Za-z0-9_.-]+)\.ts$/;
const TEST_FILE = /\.(?:test|spec)\.ts$/;
const MAX_TIMEOUT_MS = 10_000;
const MAX_RECORDS = 50;
const ALLOWED_IMPORTS: readonly string[] = ["@modelcontextprotocol/sdk", "zod", "pino"];

/** Dangerous-pattern rules. The id groups them: `exec` (code execution), `io` (raw IO), `sql`/`url` (injection). */
const SAST_RULES: readonly { readonly id: string; readonly pattern: RegExp }[] = [
  { id: "exec", pattern: /\beval\s*\(/ },
  { id: "exec", pattern: /\bnew\s+Function\s*\(/ },
  { id: "exec", pattern: /child_process/ },
  { id: "io", pattern: /console\.(?:log|info|warn|error|debug)\s*\(/ },
  { id: "io", pattern: /(?<![.\w])fetch\s*\(/ },
  { id: "io", pattern: /\baxios\b/ },
  { id: "io", pattern: /\b(?:writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|unlink|unlinkSync|rmSync)\s*\(/ },
  // Raw SQL: unsafe Prisma escapes, SQL built by string concatenation or template interpolation.
  { id: "sql", pattern: /\$(?:queryRawUnsafe|executeRawUnsafe)\s*\(/ },
  { id: "sql", pattern: /["'`]\s*(?:SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\b[^"'`]*["'`]\s*\+/i },
  // A tagged template (`$queryRaw\`...\``) is parameterized, so only untagged templates count.
  { id: "sql", pattern: /(?<![\w$)\]]\s*)`[^`]*\b(?:SELECT\s[^`]*\bFROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b[^`]*\$\{/i },
  // URL built from a template whose interpolated segment is not passed through encodeURIComponent.
  // Heuristic: it recognises literal-prefixed templates (`https://`, `/`) and a leading `${base}/`
  // followed by another unencoded segment. A URL assembled in several statements or by concatenation
  // is not detected; the review of the tool source stays the control for those.
  { id: "url", pattern: /`(?:https?:\/\/|\/)[^`]*?\$\{(?!\s*encodeURIComponent\()/ },
  { id: "url", pattern: /`\$\{[^}]+\}\/[^`]*?\$\{(?!\s*encodeURIComponent\()/ },
];
/** Built from parts so this source file does not itself look like a leaked key. */
const SECRET_PATTERNS: readonly RegExp[] = [
  new RegExp(["gh", "p_[A-Za-z0-9]{36}"].join("")),
  new RegExp(["github", "_pat_[A-Za-z0-9_]{22,}"].join("")),
  new RegExp(["AK", "IA[0-9A-Z]{16}"].join("")),
  new RegExp(["s", "k-[A-Za-z0-9]{20,}"].join("")),
  new RegExp(["-----BEGIN", "[A-Z ]*PRIVATE KEY-----"].join(" ")),
  new RegExp(["Bear", "er\\s+[A-Za-z0-9._~+/-]{20,}=*"].join("")),
  new RegExp(["(?:pass", "word|passwd|pwd|api[_-]?key|client[_-]?secret)[\"']?\\s*[:=]\\s*[\"'][^\"'\\s]{8,}[\"']"].join(""), "i"),
];
/** Quoted literal without whitespace, long enough to be a key. */
const OPAQUE_LITERAL = /["'`]([A-Za-z0-9+/=_.-]{32,})["'`]/g;
const MIN_SECRET_ENTROPY = 4;

function shannonEntropy(value: string): number {
  const counts = new Map<string, number>();
  for (const char of value) counts.set(char, (counts.get(char) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const share = count / value.length;
    entropy -= share * Math.log2(share);
  }
  return entropy;
}

/** Source without comments: documentation that names a forbidden API is not a call to it. */
function codeOnly(content: string): string {
  const source = ts.createSourceFile("tool.ts", content, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  return ts.createPrinter({ removeComments: true }).printFile(source);
}

/**
 * Globals a tool must never reference, whatever the syntax: a reference (call, alias, optional call,
 * comma call, computed access) is a finding. The wrapper's `ctx.upstreamFetch` is the only egress.
 */
const FORBIDDEN_GLOBALS = {
  eval: "exec",
  Function: "exec",
  require: "exec",
  module: "exec",
  process: "exec",
  globalThis: "exec",
  global: "exec",
  window: "exec",
  self: "exec",
  Reflect: "exec",
  fetch: "io",
  WebSocket: "io",
  XMLHttpRequest: "io",
  EventSource: "io",
  navigator: "io",
  console: "io",
} as const;
/** Member names that reach the Function constructor or the prototype chain (also by reflection helpers). */
const FORBIDDEN_MEMBERS: readonly string[] = [
  "constructor",
  "__proto__",
  "prototype",
  "getPrototypeOf",
  "setPrototypeOf",
  "getOwnPropertyDescriptor",
  "getOwnPropertyDescriptors",
  "__lookupGetter__",
  "__lookupSetter__",
  "__defineGetter__",
  "__defineSetter__",
];
const CONTEXT_PARAMETER = "ctx";
const CONTEXT_EGRESS = "upstreamFetch";
/** Declarations whose `name` is a property key, not a reference to a global. */
const NAME_OWNERS: readonly ((node: ts.Node) => boolean)[] = [
  ts.isPropertyAssignment,
  ts.isPropertyDeclaration,
  ts.isPropertySignature,
  ts.isMethodDeclaration,
  ts.isMethodSignature,
  ts.isGetAccessorDeclaration,
  ts.isSetAccessorDeclaration,
  ts.isEnumMember,
];

function isPropertyKey(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent)) return parent.name === node;
  if (ts.isQualifiedName(parent)) return parent.right === node;
  if (ts.isBindingElement(parent)) return parent.propertyName === node;
  return NAME_OWNERS.some((isOwner) => isOwner(parent)) && (parent as ts.NamedDeclaration).name === node;
}

function identifierRule(node: ts.Identifier): string | null {
  if (!Object.hasOwn(FORBIDDEN_GLOBALS, node.text) || isPropertyKey(node)) return null;
  return FORBIDDEN_GLOBALS[node.text as keyof typeof FORBIDDEN_GLOBALS];
}

function memberName(node: ts.Node): string | null {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node)) return ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : "<computed>";
  return null;
}

/**
 * Fail closed on any key that is not a literal: `obj[k]` with `k = "constructor"` reaches the same
 * members as `obj.constructor`, and no static rule can tell what `k` holds. Only number literals
 * (array positions) and string literals (checked against the denylist) pass.
 */
function isComputedKey(expression: ts.Expression | ts.PropertyName): boolean {
  return !ts.isStringLiteralLike(expression) && !ts.isNumericLiteral(expression);
}

function computedRule(node: ts.Node): string | null {
  if (ts.isElementAccessExpression(node)) return isComputedKey(node.argumentExpression) ? "exec" : null;
  if (ts.isComputedPropertyName(node)) return isComputedKey(node.expression) ? "exec" : null;
  if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
    const [specifier] = node.arguments;
    return specifier !== undefined && ts.isStringLiteralLike(specifier) ? null : "exec";
  }
  return null;
}

function keyText(declared: ts.Node): string | null {
  const key = ts.isComputedPropertyName(declared) ? declared.expression : declared;
  return ts.isIdentifier(key) || ts.isStringLiteralLike(key) ? key.text : null;
}

/**
 * Destructuring reads a member by name too. A declaration (`const { constructor: C } = value`) is a
 * BindingElement; an assignment (`({ constructor: C } = value)`, `({ constructor } = value)`) is an
 * object literal, so every property key of an object literal counts: no tool needs a key named after
 * a forbidden member.
 */
function bindingName(node: ts.Node): string | null {
  if (ts.isBindingElement(node)) return keyText(node.propertyName ?? node.name);
  if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) return keyText(node.name);
  return null;
}

/** `ctx.<anything but upstreamFetch>(...)` or a computed member of `ctx`. */
function contextRule(node: ts.Node): string | null {
  if (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node)) return null;
  if (!ts.isIdentifier(node.expression) || node.expression.text !== CONTEXT_PARAMETER) return null;
  const isCalled = ts.isCallExpression(node.parent) && node.parent.expression === node;
  const name = memberName(node);
  return ts.isElementAccessExpression(node) || (isCalled && name !== CONTEXT_EGRESS) ? "io" : null;
}

function nodeRule(node: ts.Node): string | null {
  if (ts.isIdentifier(node)) return identifierRule(node);
  if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) return "io";
  const name = memberName(node) ?? bindingName(node);
  if (name !== null && FORBIDDEN_MEMBERS.includes(name)) return "exec";
  return computedRule(node) ?? contextRule(node);
}

/** Rule ids found on the TypeScript AST (references, not text, so aliases and computed access count). */
function astFindings(content: string): string[] {
  const source = ts.createSourceFile("tool.ts", content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const found = new Set<string>();
  const visit = (node: ts.Node): void => {
    const rule = nodeRule(node);
    if (rule !== null) found.add(rule);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...found];
}

/** Rule ids of every dangerous pattern found in code (comments excluded; one entry per matching rule). */
export function sastFindings(content: string): string[] {
  const code = codeOnly(content);
  return [...SAST_RULES.filter((rule) => rule.pattern.test(code)).map((rule) => rule.id), ...astFindings(content)];
}

/** Number of hardcoded-credential findings: known key formats, inline passwords, high-entropy literals. */
export function secretFindings(content: string): number {
  const known = SECRET_PATTERNS.filter((pattern) => pattern.test(content)).length;
  const opaque = [...content.matchAll(OPAQUE_LITERAL)].filter((match) => shannonEntropy(match[1] ?? "") >= MIN_SECRET_ENTROPY).length;
  return known + opaque;
}

/** Value of a `field: "literal"` property in a tool source, or null. */
export function declaredString(content: string, field: string): string | null {
  return new RegExp(`\\b${field}\\s*:\\s*["']([^"']+)["']`).exec(content)?.[1] ?? null;
}

function numberField(content: string, field: string): number | null {
  const raw = new RegExp(`\\b${field}\\s*:\\s*([0-9_]+)`).exec(content)?.[1];
  return raw === undefined ? null : Number(raw.replaceAll("_", ""));
}

function riskTierOf(content: string): RiskTier {
  const declared = declaredString(content, "riskTier");
  return RISK_TIERS.find((tier) => tier === declared) ?? "write_high_risk";
}

function importsAllowed(content: string): boolean {
  const specifiers = [...content.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)["']([^"']+)["']/g)].map((match) => match[1] ?? "");
  return specifiers.every(
    (spec) => spec.startsWith(".") || ALLOWED_IMPORTS.includes(spec) || spec.startsWith("@modelcontextprotocol/sdk/"),
  );
}

function withinLimit(value: number | null, limit: number, isWrapped: boolean): boolean {
  return value === null ? isWrapped : value <= limit;
}

/** MAS contract checks for one tool source file (static text analysis only). */
export function contractChecks(content: string): Record<ContractCheckKey, boolean> {
  const isWrapped = /\bdefineSecureMasMcpTool\s*\(/.test(content);
  const riskTier = riskTierOf(content);
  return {
    usesGoldenWrapper: isWrapped,
    zodSchema: /\bz\.object\s*\(/.test(content) && /from\s+["']zod["']/.test(content),
    timeoutWithinLimit: withinLimit(numberField(content, "timeoutMs"), MAX_TIMEOUT_MS, isWrapped),
    maxRecordsWithinLimit: withinLimit(numberField(content, "maxRecords"), MAX_RECORDS, isWrapped),
    piiMaskedAudit: isWrapped && !/\bmaskPii\s*:\s*false\b/.test(content),
    dryRunForWrites: riskTier === "read_only" || /\bdryRun\b/.test(content),
    dependencyAllowlist: importsAllowed(content),
    sastClean: sastFindings(content).length === 0,
    secretScanClean: secretFindings(content) === 0,
  };
}

function toolFrom(file: IndexedFile): DiscoveredTool | null {
  const match = TOOL_FILE.exec(file.path);
  if (match?.[1] === undefined || match[2] === undefined || TEST_FILE.test(file.path)) return null;
  const toolName = declaredString(file.content, "name") ?? match[2].replaceAll("-", "_");
  const compliance = contractChecks(file.content);
  return {
    toolName,
    category: match[1] as ToolCategory,
    riskTier: riskTierOf(file.content),
    sourceFilePath: file.path,
    templateVersion: declaredString(file.content, "templateVersion"),
    compliance,
    isCompliant: isValidToolName(toolName) && Object.values(compliance).every(Boolean),
  };
}

/** Finds MCP tools in `tools/core/*.ts` and `tools/custom/*.ts`. */
@Injectable()
export class ToolContractAnalyzer {
  discover(files: readonly IndexedFile[]): DiscoveredTool[] {
    const tools = files.map(toolFrom).filter((tool): tool is DiscoveredTool => tool !== null);
    const unique = new Map(tools.map((tool) => [tool.toolName, tool]));
    return [...unique.values()];
  }
}
