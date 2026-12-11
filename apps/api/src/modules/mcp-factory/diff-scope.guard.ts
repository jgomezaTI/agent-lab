import { MAX_DIFF_LENGTH, type GateFinding } from "@agentlab/contracts/mcp-factory";
import { finding, toolFilePath, toolTestPaths, type GateFile, type GateInput } from "./gates.token.js";

export const MAX_CHANGED_FILES = 20;
export const MAX_CHANGED_LINES = 1000;

/** Paths no generated change may touch, whatever the repository allows (case-insensitive). */
const BUILTIN_FORBIDDEN: readonly RegExp[] = [
  /(?:^|\/)\.env[^/]*$/i,
  /^\.git(?:\/|$)/i,
  /^\.github(?:\/|$)/i,
  /(?:^|\/)node_modules(?:\/|$)/i,
  /(?:^|\/)(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|composer\.json|composer\.lock)$/i,
];

function underPrefix(path: string, prefix: string, isCaseInsensitive: boolean): boolean {
  const left = isCaseInsensitive ? path.toLowerCase() : path;
  const right = (isCaseInsensitive ? prefix.toLowerCase() : prefix).replace(/\/+$/, "");
  return left === right || left.startsWith(`${right}/`);
}

function isUnsafePath(path: string): boolean {
  return path.startsWith("/") || path.split("/").some((part) => part === ".." || part === "");
}

export function isForbiddenPath(path: string, forbiddenPaths: readonly string[]): boolean {
  return isUnsafePath(path) || BUILTIN_FORBIDDEN.some((rule) => rule.test(path)) || forbiddenPaths.some((prefix) => underPrefix(path, prefix, true));
}

function isAllowedPath(path: string, input: GateInput): boolean {
  if (input.mode === "mcp_custom_tool") {
    const toolName = input.toolName ?? "";
    return path === toolFilePath(toolName) || toolTestPaths(toolName).includes(path);
  }
  return input.allowedPaths.some((prefix) => underPrefix(path, prefix, false));
}

function fileFindings(file: GateFile, input: GateInput): GateFinding[] {
  const found: GateFinding[] = [];
  if (file.changeType === "deleted" || file.changeType === "other") found.push(finding("SCOPE-003", "scope", file.path));
  if (file.isBinary || file.isSpecialMode) found.push(finding("SCOPE-004", "scope", file.path));
  if (isForbiddenPath(file.path, input.forbiddenPaths)) found.push(finding("SCOPE-002", "scope", file.path));
  else if (!isAllowedPath(file.path, input)) found.push(finding("SCOPE-001", "scope", file.path));
  return found;
}

function hasMainChange(input: GateInput): boolean {
  if (input.mode === "product_repo_change") return input.files.length > 0;
  const main = toolFilePath(input.toolName ?? "");
  return input.files.some((file) => file.path === main && file.content !== null);
}

/** Diff scope (both modes): allowed/forbidden paths (forbidden wins), change kinds, and size caps. */
export function diffScopeFindings(input: GateInput): GateFinding[] {
  const found: GateFinding[] = [];
  if (input.mode === "product_repo_change" && input.allowedPaths.length === 0) found.push(finding("SCOPE-007", "scope", "*"));
  for (const file of input.files) found.push(...fileFindings(file, input));
  if (!hasMainChange(input)) found.push(finding("SCOPE-008", "scope", input.toolName === null ? "*" : toolFilePath(input.toolName)));
  if (input.files.length > MAX_CHANGED_FILES) found.push(finding("SCOPE-005", "scope", "*"));
  const lines = input.files.reduce((sum, file) => sum + file.linesAdded + file.linesRemoved, 0);
  if (lines > MAX_CHANGED_LINES || input.diffLength > MAX_DIFF_LENGTH) found.push(finding("SCOPE-006", "scope", "*"));
  return found;
}
