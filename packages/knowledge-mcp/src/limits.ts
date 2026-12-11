/** MAS Slide 10 contract limits and the corpus bounds of the drop-in Knowledge MCP (spec 017). */

const KIB = 1_024;
const RESULT_KIB = 256;
const BODY_KIB = 64;

/** Hard cap of records per tool call (FR-004). */
export const MAX_RECORDS = 50;
export const DEFAULT_SEARCH_LIMIT = 10;
export const DEFAULT_LIST_LIMIT = 20;
/** Hard timeout of every tool execution; `UPSTREAM_TIMEOUT_MS` can only lower it (FR-004). */
export const HARD_TIMEOUT_MS = 10_000;
export const MAX_QUERY_CHARS = 500;
export const MAX_SNIPPET_CHARS = 600;
/** Stored (sanitized) text per section; a longer section is cut and flagged `isTruncated`. */
export const MAX_SECTION_CHARS = 20_000;
/** Serialized tool result cap: trailing items are dropped (and counted) until the result fits. */
export const MAX_RESULT_BYTES = RESULT_KIB * KIB;
/** JSON-RPC request body cap for `POST /mcp`. */
export const MAX_BODY_BYTES = BODY_KIB * KIB;
export const MAX_CORPUS_FILES = 5_000;
export const MAX_FILE_BYTES = KIB * KIB;
export const MAX_CORPUS_DEPTH = 8;
export const MIN_BEARER_TOKEN_CHARS = 32;
/** Average characters per LLM token used for `tokenEstimate`. */
export const CHARS_PER_TOKEN = 4;

/** `sourceId`: lowercase slug, never a path (no `/`, `\`, `%`, NUL or leading dot). */
export const SOURCE_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{1,120}$/;
export const SECTION_ID_PATTERN = /^s[0-9]{3,4}(?:-[a-z0-9-]{1,60})?$/;
export const TICKET_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,63}$/;
export const CLIENT_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{1,62}$/;
/** MAS naming `plataforma_recurso_accion`. */
export const TOOL_NAME_PATTERN = /^[a-z0-9]+_[a-z0-9]+_[a-z0-9]+(?:_[a-z0-9]+)*$/;
/** Opaque list cursor: base64url of a bounded decimal offset. */
export const CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,16}$/;
