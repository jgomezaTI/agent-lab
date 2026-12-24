/** Local GitHub REST fixture shared by the 025 provisioning API e2e suites (never calls real GitHub). */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { GOLDEN_WRAPPER_PATH } from "@agentlab/contracts/mcp-factory";
import { GitHubProvisioningHttpService } from "../../src/modules/mcp-provisioning/github-provisioning-http.service.js";
import { GitHubProvisioningService } from "../../src/modules/mcp-provisioning/github-provisioning.service.js";
import { StarterBlueprintService } from "../../src/modules/mcp-provisioning/starter-blueprint.service.js";

const BOOTSTRAP_SHA = "1111111111111111111111111111111111111111";
const COMMIT_SHA = "2222222222222222222222222222222222222222";

export interface MockState {
  mode: "ok" | "exists" | "tampered_template" | "partial_fail" | "remote_502" | "rate_limited";
  wrapperBase64: string;
  onCreateRepo?: (() => Promise<void>) | undefined;
  authorizations: string[];
}

export interface GitHubMock {
  readonly server: ReturnType<typeof createServer>;
  readonly state: MockState;
  readonly adapter: GitHubProvisioningService;
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (c: Buffer) => { raw += c.toString("utf8"); });
    req.on("end", () => { resolve(raw.length > 0 ? JSON.parse(raw) : undefined); });
  });
}

function reply(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

type MockReply = { readonly status: number; readonly body: unknown };
type MockHandler = readonly [(method: string, url: string) => boolean, (state: MockState) => MockReply];

const GITHUB_MOCK_ROUTES: readonly MockHandler[] = [
  [(m, u) => m === "GET" && u.includes("/contents/" + GOLDEN_WRAPPER_PATH), (s) => ({ status: 200, body: { content: s.mode === "tampered_template" ? Buffer.from("// tampered\n").toString("base64") : s.wrapperBase64, encoding: "base64" } })],
  [(m, u) => m === "GET" && /\/repos\/[^/]+\/[^/]+$/.test(u), (s) => (s.mode === "exists" ? { status: 200, body: { id: 1 } } : { status: 404, body: { message: "Not Found" } })],
  [(m, u) => m === "POST" && (u.endsWith("/generate") || /\/orgs\/[^/]+\/repos$/.test(u) || /\/user\/repos$/.test(u)), createReply],
  [(m, u) => m === "GET" && u.includes("/git/ref/heads/"), (s) => (s.mode === "partial_fail" ? { status: 500, body: { message: "ref failed" } } : { status: 200, body: { object: { sha: BOOTSTRAP_SHA } } })],
  [(m, u) => m === "POST" && (u.includes("/git/blobs") || u.includes("/git/trees") || u.includes("/git/commits")), () => ({ status: 201, body: { sha: COMMIT_SHA } })],
  [(m, u) => m === "POST" && u.includes("/git/refs"), () => ({ status: 201, body: { ref: "refs/heads/master" } })],
  [(m, u) => m === "PATCH" && u.includes("/git/refs/heads/"), () => ({ status: 200, body: { ref: "refs/heads/master" } })],
  [(m, u) => m === "PATCH" && /\/repos\/[^/]+\/[^/]+$/.test(u), () => ({ status: 200, body: { default_branch: "master" } })],
  [(m, u) => m === "DELETE" && u.includes("/git/refs/heads/"), () => ({ status: 204, body: {} })],
];

function createReply(state: MockState): MockReply {
  if (state.mode === "remote_502") return { status: 500, body: { message: "boom" } };
  if (state.mode === "rate_limited") return { status: 429, body: { message: "rate limited" } };
  return { status: 201, body: { default_branch: "main" } };
}

function handleGitHubMock(method: string, url: string, state: MockState): MockReply {
  if (state.mode === "rate_limited" && method === "GET" && /\/repos\/[^/]+\/[^/]+$/.test(url)) {
    return { status: 429, body: { message: "rate limited" } };
  }
  const match = GITHUB_MOCK_ROUTES.find(([predicate]) => predicate(method, url));
  return match === undefined ? { status: 404, body: { message: "unmatched: " + method + " " + url } } : match[1](state);
}

/** Starts the fixture on a loopback port and builds a provisioning adapter pointed at it. */
export async function startGitHubMock(): Promise<GitHubMock> {
  const starter = new StarterBlueprintService().loadStarterFiles();
  const wrapper = starter.find((f) => f.path === GOLDEN_WRAPPER_PATH)?.content ?? "";
  const state: MockState = { mode: "ok", wrapperBase64: Buffer.from(wrapper, "utf8").toString("base64"), authorizations: [] };
  const server = createServer((req, res) => {
    void readJson(req).then(async () => {
      state.authorizations.push(req.headers.authorization ?? "");
      if ((req.method ?? "GET") === "POST" && /\/orgs\/[^/]+\/repos$/.test(req.url ?? "/") && state.onCreateRepo !== undefined) {
        await state.onCreateRepo();
      }
      const out = handleGitHubMock(req.method ?? "GET", req.url ?? "/", state);
      reply(res, out.status, out.body);
    });
  });
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  const addr = server.address() as AddressInfo;
  const localBaseUrl = "http://127.0.0.1:" + String(addr.port);
  const clock = { now: () => Date.now() };
  const http = new GitHubProvisioningHttpService({ get: (key: string) => (key === "GITHUB_API_BASE_URL" ? localBaseUrl : "test") } as never, clock);
  const adapter = new GitHubProvisioningService(http, clock).withDelay(() => Promise.resolve());
  return { server, state, adapter };
}

export function stopGitHubMock(mock: GitHubMock): Promise<void> {
  return new Promise<void>((resolve) => { mock.server.close(() => { resolve(); }); });
}
