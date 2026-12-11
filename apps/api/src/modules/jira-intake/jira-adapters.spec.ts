import { afterEach, describe, expect, it, vi } from "vitest";
import { jiraWebhookPayloadSchema } from "@agentlab/contracts/integrations";
import { SecretBindingRegistry } from "../vault/index.js";
import { JiraClientError, type JiraCommentRequest } from "./jira-client.token.js";
import { commentDocument } from "./jira-comment.token.js";
import { JiraIntakeRepository } from "./jira-intake.repository.js";
import { commentUrl, JIRA_TIMEOUT_MS, JiraRestClient } from "./jira-rest-client.service.js";
import { JiraSecretBindings } from "./jira-secret-bindings.service.js";
import { defaultToolName, descriptionText, parseTicket } from "./jira-ticket.service.js";

const CREDENTIAL = ["bot@enaex.cl", ["jira", "rest", "canary"].join("-")].join(":");
const SITE = "https://enaex.atlassian.net";

function adf(depth: number): Record<string, unknown> {
  return depth === 0 ? { type: "text", text: "x" } : { type: "paragraph", content: [adf(depth - 1)] };
}

describe("Jira ticket parsing", () => {
  it("flattens ADF descriptions, masks PII and caps the prompt at 4000 characters", () => {
    const payload = jiraWebhookPayloadSchema.parse({
      deliveryId: "d-1",
      issue: {
        key: "LMS-7",
        fields: {
          project: { key: "LMS" },
          labels: ["agentlab", "agentlab"],
          summary: "Reporte de ana.perez@enaex.cl",
          description: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "RUT 12.345.678-5" }] }, { type: "paragraph", content: [{ type: "text", text: "y".repeat(5000) }] }] },
        },
      },
      agentlab: { toolName: "lms_cursos_listar" },
    });
    const ticket = parseTicket(payload);
    expect(ticket).toMatchObject({ issueKey: "LMS-7", projectKey: "LMS", labels: ["agentlab"], toolName: "lms_cursos_listar" });
    expect(ticket.prompt).toHaveLength(4000);
    expect(ticket.prompt).toContain("a***@enaex.cl");
    expect(ticket.prompt).toContain("**.***.***-*");
    expect(ticket.prompt).not.toContain("12.345.678-5");
  });

  it("handles string, null and missing descriptions and bounds hostile ADF depth", () => {
    expect(descriptionText("texto")).toBe("texto");
    expect(descriptionText(null)).toBe("");
    expect(descriptionText(undefined)).toBe("");
    expect(descriptionText(adf(40))).not.toContain("x");
    expect(descriptionText(adf(3))).toBe("x\n\n\n");
    expect(descriptionText({ content: ["not a node", { text: 5 }] })).toBe("");
    expect(defaultToolName("HR_OPS-12")).toBe("jira_hr_ops_12");
  });
});

describe("Jira comment document (es-CL)", () => {
  const summary = { kind: "proposal", proposalId: "p-1", status: "queued", mode: "mcp_custom_tool", riskTier: "read_only", repositoryId: "repo-1" } as const;

  it("links only to a plain http(s) web base; otherwise prints the proposal id", () => {
    const linked = JSON.stringify(commentDocument(summary, { correlationId: null, webBaseUrl: "https://agentlab.mas.cl///" }));
    expect(linked).toContain("https://agentlab.mas.cl/mcp-factory?proposalId=p-1");
    for (const base of ["", "javascript:alert(1)", "https://user:pass@evil.test"]) {
      const plain = JSON.stringify(commentDocument(summary, { correlationId: null, webBaseUrl: base }));
      expect(plain).not.toContain("\"link\"");
      expect(plain).toContain("Propuesta p-1");
    }
    expect(JSON.stringify(commentDocument({ kind: "failed", errorCode: "rule_unavailable" }, { correlationId: null, webBaseUrl: "" }))).toContain("Código: rule_unavailable");
  });

  it("FR-004 carries status, mode, risk tier, repository and the correlation id as code; no correlation line without one", () => {
    // covers: FR-004
    const doc = commentDocument(summary, { correlationId: "req-9", webBaseUrl: "" });
    const lines = doc.content.map((block) => block.content.map((inline) => inline.text).join(""));
    expect(lines).toEqual([
      "Propuesta generada por AgentLab (rama feature desde master → PR a testing)",
      "Propuesta p-1",
      "Estado: queued",
      "Modo: mcp_custom_tool",
      "Nivel de riesgo: read_only",
      "Repositorio: repo-1",
      "Correlación: req-9",
      "Requiere aprobación humana antes de abrir el PR hacia testing:",
    ]);
    expect(doc.content[6]?.content[1]?.marks).toEqual([{ type: "code" }]);
    for (const kind of [{ kind: "unmapped" }, { kind: "failed", errorCode: "queue_full" }] as const) {
      expect(JSON.stringify(commentDocument(kind, { correlationId: "req-9", webBaseUrl: "" }))).toContain("req-9");
      expect(JSON.stringify(commentDocument(kind, { correlationId: "", webBaseUrl: "" }))).not.toContain("Correlación");
    }
  });
});

describe("Jira REST client: SSRF and redirect protection", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function request(overrides: Partial<JiraCommentRequest> = {}): JiraCommentRequest {
    return { siteUrl: SITE, credential: CREDENTIAL, issueKey: "LMS-7", body: commentDocument({ kind: "unmapped" }, { correlationId: null, webBaseUrl: "" }), ...overrides };
  }

  it("posts to the site's REST v3 comment URL with basic auth, redirect: error and a 10 s timeout", async () => {
    const calls: [URL, RequestInit][] = [];
    vi.stubGlobal("fetch", (url: URL, init: RequestInit) => {
      calls.push([url, init]);
      return Promise.resolve(new Response(JSON.stringify({ id: "10001" }), { status: 201 }));
    });
    expect(await new JiraRestClient().addComment(request())).toBe("10001");
    const [url, init] = calls[0] ?? [];
    expect(String(url)).toBe(`${SITE}/rest/api/3/issue/LMS-7/comment`);
    expect(init).toMatchObject({ method: "POST", redirect: "error" });
    expect((init?.headers as Record<string, string>)["authorization"]).toBe(`Basic ${Buffer.from(CREDENTIAL).toString("base64")}`);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(JIRA_TIMEOUT_MS).toBe(10_000);
  });

  it.each([
    ["a non-Atlassian host", { siteUrl: "https://evil.test" }],
    ["plain http", { siteUrl: "http://enaex.atlassian.net" }],
    ["a host suffix trick", { siteUrl: "https://enaex.atlassian.net.evil.test" }],
    ["a path traversal issue key", { issueKey: "../../admin" }],
    ["a userinfo site", { siteUrl: "https://bot@enaex.atlassian.net" }],
  ])("refuses %s before any network call", async (_label, overrides) => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(new JiraRestClient().addComment(request(overrides))).rejects.toMatchObject({ code: "jira_invalid_target" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ["a redirect (fetch rejects with redirect: error)", () => Promise.reject(new TypeError("unexpected redirect")), "jira_unreachable"],
    ["a timeout", () => Promise.reject(Object.assign(new Error("t"), { name: "TimeoutError" })), "jira_timeout"],
    ["an abort", () => Promise.reject(Object.assign(new Error("a"), { name: "AbortError" })), "jira_timeout"],
    ["a 403", () => Promise.resolve(new Response("{}", { status: 403 })), "jira_rejected"],
    ["a body that is not JSON", () => Promise.resolve(new Response("<html>", { status: 201 })), "jira_bad_response"],
    ["a body without an id", () => Promise.resolve(new Response("{}", { status: 201 })), "jira_bad_response"],
    ["an oversized body", () => Promise.resolve(new Response(" ".repeat(70_000), { status: 201 })), "jira_bad_response"],
    ["a body over the cap in bytes but not in characters", () => Promise.resolve(new Response(`{"id":"${"ñ".repeat(40_000)}"}`, { status: 201 })), "jira_bad_response"],
    ["a Content-Length over the cap", () => Promise.resolve(new Response("{}", { status: 201, headers: { "content-length": "70000" } })), "jira_bad_response"],
    ["an empty body", () => Promise.resolve(new Response(null, { status: 201 })), "jira_bad_response"],
  ])("maps %s to a stable code without leaking the credential", async (_label, answer, code) => {
    vi.stubGlobal("fetch", answer);
    const error = await new JiraRestClient().addComment(request()).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(JiraClientError);
    expect(error).toMatchObject({ code, message: code });
    expect(String(error)).not.toContain(CREDENTIAL);
  });

  it("builds the comment URL only for policy-conformant parts", () => {
    expect(commentUrl(SITE, "LMS-7")?.href).toBe(`${SITE}/rest/api/3/issue/LMS-7/comment`);
    expect(commentUrl(`${SITE}/`, "LMS-7")).toBeNull();
  });
});

describe("Jira secret bindings (revocation guard)", () => {
  it("registers with the vault registry and reports a secret as bound while a live connection uses it", async () => {
    const registry = new SecretBindingRegistry();
    const asked: unknown[] = [];
    const repository = { liveConnectionsUsing: (id: string) => Promise.resolve(asked.push(id) && id === "hook" ? 1 : 0) };
    const bindings = new JiraSecretBindings(registry, repository as never);
    expect(await registry.isBound("hook")).toBe(false);
    bindings.onModuleInit();
    expect([await registry.isBound("hook"), await registry.isBound("other")]).toEqual([true, false]);
    expect(asked).toEqual(["hook", "other"]);
  });

  it("counts only live connections that reference the secret as API credential or webhook secret", async () => {
    const calls: unknown[] = [];
    const prisma = { jiraConnection: { count: (args: unknown) => Promise.resolve(calls.push(args)) } };
    expect(await new JiraIntakeRepository(prisma as never).liveConnectionsUsing("s1")).toBe(1);
    expect(calls).toEqual([{ where: { deletedAt: null, OR: [{ apiCredentialRefId: "s1" }, { webhookSecretRefId: "s1" }] } }]);
  });
});
