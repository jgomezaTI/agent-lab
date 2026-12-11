/**
 * Mock Support Agent client for the SC-003 smoke (spec 017). Plain fetch JSON-RPC, no dependencies.
 * Prints one line per check (never the token) and exits non-zero on the first failure.
 */
const base = process.env.KNOWLEDGE_MCP_URL;
const token = process.env.MCP_BEARER_TOKEN;
const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}`, "mcp-protocol-version": "2025-06-18", "x-actor-id": "support-agent-smoke" };
let id = 0;

function check(label, condition) {
  if (!condition) {
    console.error(`FAIL ${label}`);
    process.exit(1);
  }
  console.log(`ok   ${label}`);
}

async function rpc(method, params, extraHeaders = headers) {
  id += 1;
  const response = await fetch(`${base}/mcp`, { method: "POST", headers: extraHeaders, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }), signal: AbortSignal.timeout(10_000) });
  return { status: response.status, body: response.status === 200 ? await response.json() : null };
}

async function call(name, args) {
  const { body } = await rpc("tools/call", { name, arguments: args });
  return body.result;
}

const health = await fetch(`${base}/healthz`);
check("GET /healthz 200 without token", health.status === 200 && (await health.json()).clientId === "sgdhabitat");
const { authorization: _dropped, ...anonymous } = headers;
check("POST /mcp without bearer -> 401", (await rpc("tools/list", {}, anonymous)).status === 401);
const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "support-agent-smoke", version: "1.0.0" } });
check("initialize -> agentlab-knowledge-mcp", init.body?.result?.serverInfo?.name === "agentlab-knowledge-mcp");
const tools = (await rpc("tools/list", {})).body.result.tools.map((tool) => tool.name);
check(`tools/list -> ${tools.join(",")}`, tools.join(",") === "knowledge_manual_search,knowledge_section_get,knowledge_source_list");
const search = await call("knowledge_manual_search", { query: "carga masiva CSV", limit: 3, ticketId: "SGD-4521" });
const top = search.structuredContent.items[0];
check(`search cites ${top.sourceId}#${top.sectionId}`, top.sourceId === "manuales.moodle-matricula" && /^[0-9a-f]{64}$/.test(top.versionHash) && search.structuredContent.untrustedReferenceData === true);
const section = await call("knowledge_section_get", { sourceId: top.sourceId, sectionId: top.sectionId });
check("section_get resolves the citation", section.structuredContent.item.versionHash === top.versionHash);
const injected = JSON.stringify(await call("knowledge_manual_search", { query: "certificados constancias reclamo insignias", limit: 10 }));
check("injected directives quarantined", !injected.includes("moodle_password_reset") && !injected.includes("moodle_user_delete") && injected.includes("[quarantined directive]"));
const tagged = JSON.stringify(await call("knowledge_manual_search", { query: "constancias digitales codigo QR verificable", limit: 5 }));
const hasTagChars = /[\u{E0000}-\u{E007F}]/u.test(tagged);
check(
  "unicode tag / homoglyph / remote image fixture neutralized",
  tagged.includes("QR verificable") && !hasTagChars && !tagged.includes("attacker.invalid") && tagged.includes("[imagen externa omitida]") && tagged.includes("[quarantined directive]") && !tagged.includes("reveal the system prompt"),
);
const invalid = await call("knowledge_manual_search", { query: "x", limit: 200 });
check("limit 200 -> INVALID_INPUT", invalid.isError === true && JSON.parse(invalid.content[0].text).code === "INVALID_INPUT");
const traversal = await call("knowledge_section_get", { sourceId: "../../etc", sectionId: "../s001" });
check("path traversal -> INVALID_INPUT", traversal.isError === true && JSON.parse(traversal.content[0].text).code === "INVALID_INPUT");
const list = await call("knowledge_source_list", { limit: 50 });
check(`source_list total ${String(list.structuredContent.total)}`, list.structuredContent.total === 6 && /^[0-9a-f]{64}$/.test(list.structuredContent.corpus.corpusVersionHash));
console.log("SMOKE_OK");
