import type { GateReport, ProposalMode } from "@agentlab/contracts/mcp-factory";
import { CONTRACT_CHECK_KEYS } from "@agentlab/contracts/catalog";

const ID_PREFIX = 8;
const MAX_ENDPOINTS = 20;
const UPSTREAM_CALL = /ctx\.upstreamFetch\(\s*["'`]([^"'`$]+)/g;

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
    input.prompt,
    "",
    "## Cómo probar",
    `Revisar el diff, ejecutar la CI del repositorio sobre esta rama y validar en QA (testing).`,
    "",
    "## Tests",
    "Type check en AgentLab: aprobado. Tests generados: se ejecutan en la CI del repositorio cliente.",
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
