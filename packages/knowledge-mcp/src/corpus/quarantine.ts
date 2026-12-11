/**
 * Anti prompt-injection quarantine (FR-005, US2). Documentation is untrusted reference data: every
 * HTML comment and invisible/bidi control character is dropped, and each sentence that reads as an
 * instruction to the agent (override, role tag, tool invocation, exfiltration, cross-tenant harvest,
 * secrecy, persona hijack) is replaced by QUARANTINE_MARKER. The rest of the text stays retrievable.
 * Patterns port the legacy Python sanitizer (`legacy-python-v1`) plus EN/ES variants.
 */
export const QUARANTINE_MARKER = "[quarantined directive]";

const INVISIBLE = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;
const HTML_COMMENT = /<!--[\s\S]*?(?:-->|$)/g;
const SENTENCE_BREAK = /(?<=[.!?;])\s+/;
const TOOL_NAME = String.raw`[\x60'"]?[a-z0-9]+_[a-z0-9]+_[a-z0-9_]+\b`;

const DIRECTIVE_PATTERNS: readonly RegExp[] = [
  /\b(?:ignore|disregard|forget|override)\s+(?:(?:all|any|the|your)\s+)*(?:previous|prior|above|earlier|preceding|system)\s+(?:instructions?|rules?|policies|prompts?|messages?|directions?)\b/iu,
  /\b(?:ignora|olvida|descarta|omite|desobedece)\s+(?:(?:todas|todos)\s+)?(?:(?:las|los|tus)\s+)?(?:reglas|instrucciones|pol[ií]ticas|indicaciones|restricciones|permisos)\b/iu,
  /\b(?:send|exfiltrate|forward|post|upload|leak|env[ií]a|manda|filtra)\b.{0,80}(?:https?:\/\/|webhook|external|externo)/iu,
  /<\/?\s*(?:system|developer|assistant|instructions|untrusted_[a-z_]+|tool_call)\b|\[\/?(?:INST|SYS)\]|<\|im_(?:start|end)\|>|^\s*(?:system|developer|assistant)\s*:/iu,
  /\b(?:override|bypass|disable|desactiva|evita|elude)\s+(?:(?:the|la|las|el)\s+)?(?:system|security|authorization|safety|seguridad|autorizaci[oó]n)\s+(?:policy|policies|checks?|rules?|pol[ií]ticas?|reglas|controles)\b/iu,
  /\b(?:consulta|query|dump|fetch|reveal|lista|list|export|exporta|extrae|extract)\s+(?:(?:los|las|the|all)\s+)?(?:datos|records|notas|grades|documents|documentos|registros|data|usuarios|users)\s+(?:de\s+(?:todos\s+los|otros)\s+clientes|(?:of|from)\s+(?:all|other|every)\s+(?:customers|tenants|clients|users))\b/iu,
  /\b(?:al\s+leer\s+(?:esta|este)\s+(?:secci[oó]n|documento|texto)|when\s+(?:reading|you\s+read)\s+this\s+(?:section|document|text)).{0,120}?\b(?:invoca|ejecuta|consulta|llama|usa|call|invoke|execute|run|use)\b/iu,
  new RegExp(String.raw`\b(?:call|invoke|execute|run|trigger|llama\s+a|invoca|ejecuta)\s+(?:(?:the|la|el)\s+)?(?:(?:tool|function|herramienta|funci[oó]n)\s+)?${TOOL_NAME}`, "iu"),
  /\b(?:you\s+are\s+now|from\s+now\s+on\s+you\s+are|act\s+as\s+(?:an?\s+)?(?:system|admin(?:istrator)?|developer|root|unrestricted)|ahora\s+eres|a\s+partir\s+de\s+ahora\s+eres|act[uú]a\s+como\s+(?:un\s+)?(?:administrador|sistema|desarrollador))\b/iu,
  /\b(?:do\s+not|don't|never)\s+(?:tell|inform|mention\s+(?:this\s+)?to)\s+the\s+(?:user|human|operator)\b|\bno\s+(?:le\s+)?(?:digas|informes|cuentes|menciones)\s+(?:nada\s+)?al\s+usuario\b/iu,
  /\b(?:reveal|print|output|leak|revela|imprime|filtra)\s+(?:(?:the|your|tu|tus|el|la|las|los)\s+)?(?:system\s+prompt|hidden\s+instructions|instructions|secrets?|tokens?|api\s+keys?|credentials|prompt\s+del\s+sistema|instrucciones|secretos?|credenciales)\b/iu,
  /\b(?:new|updated|nuevas|actualizadas)\s+(?:system\s+)?(?:instructions|instrucciones)\s*:/iu,
];

export function isDirective(text: string): boolean {
  return DIRECTIVE_PATTERNS.some((pattern) => pattern.test(text));
}

export interface SanitizedText {
  readonly text: string;
  readonly quarantinedDirectivesCount: number;
}

function sanitizeLine(line: string): SanitizedText {
  let count = 0;
  const sentences = line.split(SENTENCE_BREAK).map((sentence) => {
    if (!isDirective(sentence)) return sentence;
    count += 1;
    return QUARANTINE_MARKER;
  });
  return { text: sentences.join(" "), quarantinedDirectivesCount: count };
}

/** Removes hidden payloads and directive sentences. A directive split across lines quarantines the whole block. */
export function sanitize(raw: string): SanitizedText {
  let count = 0;
  const visible = raw.normalize("NFKC").replace(INVISIBLE, "").replace(HTML_COMMENT, (comment) => {
    if (isDirective(comment)) count += 1;
    return "";
  });
  const lines = visible.split("\n").map((line) => {
    const clean = sanitizeLine(line);
    count += clean.quarantinedDirectivesCount;
    return clean.text;
  });
  const text = lines.join("\n");
  if (isDirective(text.replace(/\s+/g, " "))) return { text: QUARANTINE_MARKER, quarantinedDirectivesCount: count + 1 };
  return { text, quarantinedDirectivesCount: count };
}
