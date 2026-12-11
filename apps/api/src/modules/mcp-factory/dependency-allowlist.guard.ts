import { posix } from "node:path";
import type { GateFinding } from "@agentlab/contracts/mcp-factory";
import ts from "typescript";
import { finding, isTestPath, type GateInput } from "./gates.token.js";

const ALLOWED_PACKAGES: readonly string[] = ["@modelcontextprotocol/sdk", "zod", "pino"];
/** Node built-ins a co-located unit test may use (no third-party test runner is added to client repos). */
const TEST_BUILTINS: readonly string[] = ["node:test", "node:assert", "node:assert/strict"];
const DANGEROUS_BUILTINS = /^(?:node:)?(?:child_process|fs|fs\/promises|vm|worker_threads|net|tls|http|https|http2|dgram|cluster|process|os)$/;
const MANIFEST = /(?:^|\/)(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock)$/;
const DYNAMIC = "<dynamic>";

function literal(node: ts.Node | undefined): string {
  return node !== undefined && ts.isStringLiteralLike(node) ? node.text : DYNAMIC;
}

function callSpecifier(node: ts.CallExpression): string | null {
  const callee = node.expression;
  const isImport = callee.kind === ts.SyntaxKind.ImportKeyword;
  const isRequire = ts.isIdentifier(callee) && callee.text === "require";
  return isImport || isRequire ? literal(node.arguments[0]) : null;
}

function nodeSpecifier(node: ts.Node): string | null {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    return node.moduleSpecifier === undefined ? null : literal(node.moduleSpecifier);
  }
  if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
    return literal(node.moduleReference.expression);
  }
  return ts.isCallExpression(node) ? callSpecifier(node) : null;
}

/** Every module specifier of a TypeScript source (parse only, nothing is executed or resolved). */
export function importSpecifiers(path: string, content: string): string[] {
  const source = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const specifier = nodeSpecifier(node);
    if (specifier !== null) found.push(specifier);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function relativeExists(from: string, specifier: string, known: ReadonlySet<string>): boolean {
  const base = posix.normalize(posix.join(posix.dirname(from), specifier));
  const stem = base.replace(/\.js$/, "");
  return [base, `${stem}.ts`, `${stem}/index.ts`].some((candidate) => !candidate.startsWith("..") && known.has(candidate));
}

function packageAllowed(specifier: string, path: string): boolean {
  if (ALLOWED_PACKAGES.includes(specifier) || specifier.startsWith("@modelcontextprotocol/sdk/")) return true;
  return isTestPath(path) && TEST_BUILTINS.includes(specifier);
}

function specifierFinding(path: string, specifier: string, known: ReadonlySet<string>): GateFinding | null {
  if (specifier.startsWith(".")) return relativeExists(path, specifier, known) ? null : finding("SCA-003", "sca", `${path}:${specifier}`);
  if (DANGEROUS_BUILTINS.test(specifier)) return finding("SCA-002", "sca", `${path}:${specifier}`);
  return packageAllowed(specifier, path) ? null : finding("SCA-001", "sca", `${path}:${specifier}`);
}

/** Anti-slopsquatting / SCA: allowlisted packages, existing relative modules, no manifest or lockfile edits. */
export function dependencyFindings(input: GateInput): GateFinding[] {
  const known = new Set([...input.repoFiles, ...input.files.map((file) => file.path)]);
  const found: GateFinding[] = [];
  for (const file of input.files) {
    if (MANIFEST.test(file.path)) found.push(finding("SCA-004", "sca", file.path));
    if (file.content === null || !file.path.endsWith(".ts")) continue;
    for (const specifier of importSpecifiers(file.path, file.content)) {
      const issue = specifierFinding(file.path, specifier, known);
      if (issue !== null) found.push(issue);
    }
  }
  return found;
}
