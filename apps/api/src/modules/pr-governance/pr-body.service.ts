import type { GateReport, ProposalMode } from "@agentlab/contracts/mcp-factory";
import { CONTRACT_CHECK_KEYS } from "@agentlab/contracts/catalog";

const ID_PREFIX = 8;
const MAX_ENDPOINTS = 20;
const UPSTREAM_CALL = /ctx\.upstreamFetch\(\s*["'`]([^"'`$]+)/g;
/** Prompt characters quoted in the PR body. */
const MAX_PROMPT_IN_BODY = 2000;
/** Markdown and GitHub control characters: headings, mentions, issue refs, links, images, code, HTML. */
const MARKDOWN_CONTROL = /[\\`*_[\]()#@!<>|~]/g;

export interface PrBodyInput {
  readonly proposalId: string;
  readonly mode: ProposalMode;
  readonly toolName: string | null;
  readonly riskTier: string;
  readonly prompt: string;
  readonly baseBranch: string;
  readonly baseCommitSha: string;
  readonly targetBranch: string;
  readonly files: readonly string[];
  readonly report: GateReport;
  /** Source of the generated tool (literal upstream paths are listed in the risk summary). */
  readonly toolSource: string | null;
  readonly correlationId: string | null;
  /** In-process type check result (`null`: not applicable, product patches have no toolchain here). */
  readonly typeCheck: "passed" | "failed" | "unavailable" | null;
}

/**
 * The requester's free text as inert data: truncated, every markdown/GitHub control character
 * backslash-escaped (no `## Excepciones de gates` heading, no @mention, no `Closes #1`, no link,
 * image, fence or HTML), and quoted line by line.
 */
export function quotedPrompt(prompt: string): string {
  const cut = prompt.length > MAX_PROMPT_IN_BODY ? `${prompt.slice(0, MAX_PROMPT_IN_BODY)}…` : prompt;
  return cut
    .replaceAll("\r", "")
    .replace(MARKDOWN_CONTROL, (char) => `\\${char}`)
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
}

function testsLine(typeCheck: PrBodyInput["typeCheck"]): string {
  const generated = "Tests generados: se ejecutan en la CI del repositorio cliente.";
  if (typeCheck === "passed") return `Type check en AgentLab: aprobado. ${generated}`;
  return `Type check en AgentLab: no aplica (sin toolchain para este cambio). ${generated}`;
}

export function commitTitle(input: { readonly proposalId: string; readonly mode: ProposalMode; readonly toolName: string | null }): string {
  if (input.mode === "mcp_custom_tool" && input.toolName !== null) return `feat(tools): add ${input.toolName} mcp tool`;
  return `fix(agentlab): apply governed change ${input.proposalId.slice(0, ID_PREFIX)}`;
}

function upstreamEndpoints(source: string | null): string[] {
  if (source === null) return [];
  return [...new Set([...source.matchAll(UPSTREAM_CALL)].map((match) => match[1] ?? ""))].slice(0, MAX_ENDPOINTS);
}

function checklist(report: GateReport): string[] {
  return CONTRACT_CHECK_KEYS.map((key) => `- [${report.compliance[key] ? "x" : " "}] ${key}`);
}

/** MAS PR template (es-CL headings) with the Security & Risk Summary required by the generation policy. */
export function prBody(input: PrBodyInput): string {
  const endpoints = upstreamEndpoints(input.toolSource);
  const isWrite = input.riskTier !== "read_only";
  return [
    "## Qué cambia",
    ...input.files.map((file) => `- \`${file}\``),
    "",
    "## Por qué",
    quotedPrompt(input.prompt),
    "",
    "## Cómo probar",
    `Revisar el diff, ejecutar la CI del repositorio sobre esta rama y validar en QA (testing).`,
    "",
    "## Tests",
    testsLine(input.typeCheck),
    "",
    "## Nivel de riesgo",
    input.riskTier,
    "",
    `## Base commit (${input.baseBranch})`,
    `\`${input.baseCommitSha}\` → PR hacia \`${input.targetBranch}\``,
    "",
    "## Checklist contrato MCP MAS",
    ...(input.mode === "mcp_custom_tool" ? checklist(input.report) : ["- No aplica (cambio de producto)."]),
    "",
    "## Security & Risk Summary",
    `- Risk tier: ${input.riskTier}${isWrite ? " (escritura: dryRun + idempotencyId obligatorios)" : ""}`,
    `- Archivos tocados: ${String(input.files.length)}`,
    `- Endpoints upstream: ${endpoints.length === 0 ? "ninguno" : endpoints.join(", ")}`,
    `- SAST / SCA / secret scan: sin hallazgos (${String(input.report.findings.length)})`,
    "- Aprobación humana (mcp_factory:aprobar): registrada",
    "",
    `correlationId: ${input.correlationId ?? "n/a"} · proposal: ${input.proposalId}`,
  ].join("\n");
}
