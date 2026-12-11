/** es-CL copy of the single Jira comment per delivery (plan Q16-06 / Q16-12). No prompt or diff text. */
const COMMENT_COPY = {
  header: "Propuesta generada por AgentLab (rama feature desde master → PR a testing)",
  proposal: "Propuesta",
  approval: "Requiere aprobación humana antes de abrir el PR hacia testing:",
  unmapped:
    "Hola. AgentLab no encontró una regla de enrutamiento para este ticket (proyecto y etiqueta). No se creó ninguna rama ni PR. Pide a un administrador que agregue la regla o revisa la etiqueta del ticket.",
  failed: "AgentLab no pudo crear la propuesta para este ticket. No se creó ninguna rama ni PR. Código:",
  status: "Estado:",
  mode: "Modo:",
  riskTier: "Nivel de riesgo:",
  repository: "Repositorio:",
  correlation: "Correlación:",
} as const;

/** Values come from the stored proposal and delivery, never from the ticket text (FR-004). */
export interface ProposalSummary {
  readonly proposalId: string;
  readonly status: string;
  readonly mode: string;
  readonly riskTier: string;
  readonly repositoryId: string;
}

export type CommentKind =
  | ({ readonly kind: "proposal" } & ProposalSummary)
  | { readonly kind: "unmapped" }
  | { readonly kind: "failed"; readonly errorCode: string };

/** What the comment needs besides its kind: the delivery's correlation id and the web origin for links. */
export interface CommentContext {
  readonly correlationId: string | null;
  readonly webBaseUrl: string;
}

type AdfInline = { type: "text"; text: string; marks?: { type: string; attrs?: Record<string, string> }[] };
type AdfBlock = { type: "paragraph"; content: AdfInline[] };
export interface AdfDocument {
  readonly version: 1;
  readonly type: "doc";
  readonly content: AdfBlock[];
}

function text(value: string): AdfInline {
  return { type: "text", text: value };
}

function code(value: string): AdfInline {
  return { type: "text", text: value, marks: [{ type: "code" }] };
}

function link(label: string, href: string): AdfInline {
  return { type: "text", text: label, marks: [{ type: "link", attrs: { href } }] };
}

function paragraph(...content: AdfInline[]): AdfBlock {
  return { type: "paragraph", content };
}

/** The web origin for links, only when it is a plain http(s) URL; otherwise links are left out. */
function webBase(webBaseUrl: string): string | null {
  const base = webBaseUrl.trim().replace(/\/+$/, "");
  if (!URL.canParse(base)) return null;
  const url = new URL(base);
  return ["https:", "http:"].includes(url.protocol) && url.username === "" && url.password === "" ? base : null;
}

function proposalLine(base: string | null, proposalId: string): AdfBlock {
  const label = `${COMMENT_COPY.proposal} ${proposalId}`;
  if (base === null) return paragraph(text(label));
  return paragraph(link(label, `${base}/mcp-factory?proposalId=${encodeURIComponent(proposalId)}`));
}

function approvalLine(base: string | null): AdfBlock {
  if (base === null) return paragraph(text(COMMENT_COPY.approval));
  return paragraph(text(`${COMMENT_COPY.approval} `), link(`${base}/approvals`, `${base}/approvals`));
}

function field(label: string, value: string): AdfBlock {
  return paragraph(text(`${label} `), code(value));
}

/** Every comment carries the correlation id so support can find the request in the logs. */
function correlationLine(correlationId: string | null): AdfBlock[] {
  return correlationId === null || correlationId === "" ? [] : [field(COMMENT_COPY.correlation, correlationId)];
}

function summaryLines(summary: ProposalSummary): AdfBlock[] {
  return [
    field(COMMENT_COPY.status, summary.status),
    field(COMMENT_COPY.mode, summary.mode),
    field(COMMENT_COPY.riskTier, summary.riskTier),
    field(COMMENT_COPY.repository, summary.repositoryId),
  ];
}

/** Jira Cloud REST v3 comment body (Atlassian Document Format). */
export function commentDocument(comment: CommentKind, context: CommentContext): AdfDocument {
  const correlation = correlationLine(context.correlationId);
  if (comment.kind === "unmapped") return { version: 1, type: "doc", content: [paragraph(text(COMMENT_COPY.unmapped)), ...correlation] };
  if (comment.kind === "failed") return { version: 1, type: "doc", content: [paragraph(text(`${COMMENT_COPY.failed} ${comment.errorCode}`)), ...correlation] };
  const base = webBase(context.webBaseUrl);
  return {
    version: 1,
    type: "doc",
    content: [paragraph(text(COMMENT_COPY.header)), proposalLine(base, comment.proposalId), ...summaryLines(comment), ...correlation, approvalLine(base)],
  };
}
