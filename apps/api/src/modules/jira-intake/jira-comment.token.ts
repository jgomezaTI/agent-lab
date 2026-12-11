/** es-CL copy of the single Jira comment per delivery (plan Q16-06 / Q16-12). No prompt or diff text. */
export const COMMENT_COPY = {
  header: "Propuesta generada por AgentLab (rama feature desde master → PR a testing)",
  proposal: "Propuesta",
  approval: "Requiere aprobación humana antes de abrir el PR hacia testing:",
  unmapped:
    "Hola. AgentLab no encontró una regla de enrutamiento para este ticket (proyecto y etiqueta). No se creó ninguna rama ni PR. Pide a un administrador que agregue la regla o revisa la etiqueta del ticket.",
  failed: "AgentLab no pudo crear la propuesta para este ticket. No se creó ninguna rama ni PR. Código:",
} as const;

export type CommentKind =
  | { readonly kind: "proposal"; readonly proposalId: string }
  | { readonly kind: "unmapped" }
  | { readonly kind: "failed"; readonly errorCode: string };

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

/** Jira Cloud REST v3 comment body (Atlassian Document Format). */
export function commentDocument(comment: CommentKind, webBaseUrl: string): AdfDocument {
  if (comment.kind === "unmapped") return { version: 1, type: "doc", content: [paragraph(text(COMMENT_COPY.unmapped))] };
  if (comment.kind === "failed") return { version: 1, type: "doc", content: [paragraph(text(`${COMMENT_COPY.failed} ${comment.errorCode}`))] };
  return {
    version: 1,
    type: "doc",
    content: [paragraph(text(COMMENT_COPY.header)), proposalLine(webBase(webBaseUrl), comment.proposalId), approvalLine(webBase(webBaseUrl))],
  };
}
