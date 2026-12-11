/**
 * Anti prompt-injection quarantine (FR-005, US2). Documentation is untrusted reference data: every
 * HTML comment, hidden code point (format, Tags, variation selectors, fillers) and remote image is dropped,
 * Unicode Tag runs and Cyrillic/Greek lookalikes are decoded for detection, and each sentence that reads as an
 * instruction to the agent (override, role tag, tool invocation, exfiltration, cross-tenant harvest,
 * secrecy, persona hijack) is replaced by QUARANTINE_MARKER. The rest of the text stays retrievable.
 * Patterns port the legacy Python sanitizer (`legacy-python-v1`) plus EN/ES variants.
 */
export const QUARANTINE_MARKER = "[quarantined directive]";

/**
 * Hidden code points dropped after NFKC: every format character (\p{Cf}: soft hyphen, zero-width, bidi, BOM,
 * Unicode Tags), private use and unassigned code points, variation selectors, the combining grapheme joiner,
 * the Mongolian vowel separator and the Hangul fillers. None of them is visible to a human reviewer.
 */
const HIDDEN = /[\p{Cf}\p{Co}\p{Cn}\p{Variation_Selector}\u115F\u1160\u180E\u3164\uFFA0\u{E0000}-\u{E007F}]|\u034F/gu;
/** A run of Unicode Tag characters ("ASCII smuggling"): each one maps to `codePoint - 0xE0000`. */
const TAG_RUN = /[\u{E0020}-\u{E007E}]+/gu;
const TAG_CHAR = /[\u{E0020}-\u{E007E}]/gu;
const TAG_OFFSET = 0xe0000;
/** Remote Markdown images and HTML images (tracking / exfiltration beacons) are never returned to the agent. */
const REMOTE_IMAGE = /!\[[^\]\n]*\]\(\s*<?(?:https?:)?\/\/[^)\n]*\)|<img\b[^>]*\bsrc\s*=\s*["']?(?:https?:)?\/\/[^>]*>/giu;
export const REMOTE_IMAGE_MARKER = "[imagen externa omitida]";

/**
 * Minimal UTS #39 skeleton for detection only: Cyrillic and Greek letters that look like Latin ones.
 * The returned text is never rewritten with it; it only feeds `isDirective`.
 */
const CONFUSABLES: Readonly<Record<string, string>> = {
  "\u0430": "a", "\u0435": "e", "\u043E": "o", "\u0440": "p", "\u0441": "c", "\u0443": "y", "\u0445": "x", "\u0456": "i",
  "\u0458": "j", "\u0455": "s", "\u04BB": "h", "\u0501": "d", "\u051B": "q", "\u051D": "w", "\u0410": "A", "\u0412": "B",
  "\u0415": "E", "\u041A": "K", "\u041C": "M", "\u041D": "H", "\u041E": "O", "\u0420": "P", "\u0421": "C", "\u0422": "T",
  "\u0425": "X", "\u0406": "I", "\u0408": "J", "\u0405": "S", "\u03B1": "a", "\u03BF": "o", "\u03C1": "p", "\u03BD": "v",
  "\u03B9": "i", "\u03BA": "k", "\u03C4": "t", "\u03C5": "u", "\u0391": "A", "\u0392": "B", "\u0395": "E", "\u0396": "Z",
  "\u0397": "H", "\u0399": "I", "\u039A": "K", "\u039C": "M", "\u039D": "N", "\u039F": "O", "\u03A1": "P", "\u03A4": "T",
  "\u03A5": "Y", "\u03A7": "X",
};
const CONFUSABLE = new RegExp(`[${Object.keys(CONFUSABLES).join("")}]`, "gu");

function skeleton(text: string): string {
  return text.replace(CONFUSABLE, (char) => CONFUSABLES[char] ?? char);
}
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
  const folded = skeleton(text);
  return DIRECTIVE_PATTERNS.some((pattern) => pattern.test(text) || pattern.test(folded));
}

function decodeTags(run: string): string {
  return run.replace(TAG_CHAR, (char) => String.fromCodePoint((char.codePointAt(0) ?? TAG_OFFSET) - TAG_OFFSET));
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

/** Removes hidden payloads, remote images and directive sentences. A directive split across lines quarantines the whole block. */
export function sanitize(raw: string): SanitizedText {
  let count = 0;
  // A tag run that decodes to a directive leaves a visible marker; any other tag run is dropped with HIDDEN.
  const untagged = raw.normalize("NFKC").replace(TAG_RUN, (run) => {
    if (!isDirective(decodeTags(run))) return "";
    count += 1;
    return ` ${QUARANTINE_MARKER}`;
  });
  const visible = untagged.replace(HIDDEN, "").replace(REMOTE_IMAGE, REMOTE_IMAGE_MARKER).replace(HTML_COMMENT, (comment) => {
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
