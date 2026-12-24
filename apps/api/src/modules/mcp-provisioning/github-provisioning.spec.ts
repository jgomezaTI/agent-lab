import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { GOLDEN_WRAPPER_PATH } from "@agentlab/contracts/mcp-factory";
import { describe, expect, it } from "vitest";
import { GitHubProvisioningHttpService, provisioningApiBaseUrl } from "./github-provisioning-http.service.js";
import { GitHubProvisioningService } from "./github-provisioning.service.js";
import { ProvisioningRemoteError, type RemoteProvisionRequest } from "./mcp-provisioning.token.js";
import { StarterBlueprintService } from "./starter-blueprint.service.js";

interface RecordedCall {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
}

type RouteMatch = readonly [string, (call: RecordedCall) => { readonly status: number; readonly body: unknown }];

const EXPECTED_GIT_URL = "https://github.com/MAS-Consultores/mcp-enaex-sgdhabitat.git";
const GET_REPOS = "GET /repos/";
const POST_ORGS = "POST /orgs/";
const BOOTSTRAP_SHA = "1111111111111111111111111111111111111111";
const COMMIT_SHA = "2222222222222222222222222222222222222222";
const TEST_TOKEN = "test-pat-for-local-mock";

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => {
      raw += chunk.toString("utf8");
    });
    req.on("end", () => {
      resolve(raw.length > 0 ? JSON.parse(raw) : undefined);
    });
  });
}

function writeJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
}

async function startRouteMock(routes: readonly RouteMatch[]): Promise<{ baseUrl: string; calls: RecordedCall[]; close: () => Promise<void> }> {
  const calls: RecordedCall[] = [];
  const server = createServer((req, res) => {
    void readBody(req).then((body) => {
      const call: RecordedCall = { method: req.method ?? "GET", url: req.url ?? "/", body };
      calls.push(call);
      const key = `${call.method} ${call.url}`;
      const match = routes.find(([pattern]) => key.includes(pattern));
      const reply = match === undefined ? { status: 500, body: { unexpected: key } } : match[1](call);
      if (reply.status === 302) {
        res.writeHead(302, { Location: "https://evil.example" });
        res.end();
        return;
      }
      writeJson(res, reply.status, reply.body);
    });
  });
  server.unref();
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const addr = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${String(addr.port)}`, calls, close: () => new Promise<void>((resolve) => { server.close(() => { resolve(); }); }) };
}

function makeService(baseUrl: string): GitHubProvisioningService {
  const config = { get: (key: string) => (key === "GITHUB_API_BASE_URL" ? baseUrl : undefined) };
  const clock = { now: () => Date.now() };
  const http = new GitHubProvisioningHttpService(config as never, clock);
  return new GitHubProvisioningService(http, clock).withDelay(() => Promise.resolve());
}

function baseRequest(overrides: Partial<RemoteProvisionRequest> = {}): RemoteProvisionRequest {
  return {
    token: TEST_TOKEN,
    githubOwner: "MAS-Consultores",
    repoName: "mcp-enaex-sgdhabitat",
    templateMode: "builtin",
    templateRepo: null,
    productionBranch: "master",
    integrationBranch: "testing",
    starterFiles: [{ path: "README.md", content: "# starter\n" }],
    onRepositoryCreated: () => Promise.resolve(),
    ...overrides,
  };
}



describe("025 AC-01 AC-02 AC-03 AC-04 AC-07 GitHubProvisioningService", () => {
  it("025 AC-01 provisions builtin private org repo with fast-forward commit and zero force: true", async () => {
    const createdUrls: string[] = [];
    const { baseUrl, calls } = await startRouteMock([
      ["GET /repos/MAS-Consultores/mcp-enaex-sgdhabitat/git/ref/heads/main", () => ({ status: 200, body: { object: { sha: BOOTSTRAP_SHA } } })],
      ["GET /repos/MAS-Consultores/mcp-enaex-sgdhabitat", () => ({ status: 404, body: {} })],
      ["POST /orgs/MAS-Consultores/repos", () => ({ status: 201, body: { default_branch: "main" } })],
      ["POST /repos/MAS-Consultores/mcp-enaex-sgdhabitat/git/blobs", () => ({ status: 201, body: { sha: "blob-1" } })],
      ["POST /repos/MAS-Consultores/mcp-enaex-sgdhabitat/git/trees", () => ({ status: 201, body: { sha: "tree-1" } })],
      ["POST /repos/MAS-Consultores/mcp-enaex-sgdhabitat/git/commits", () => ({ status: 201, body: { sha: COMMIT_SHA } })],
      ["POST /repos/MAS-Consultores/mcp-enaex-sgdhabitat/git/refs", () => ({ status: 201, body: {} })],
      ["PATCH /repos/MAS-Consultores/mcp-enaex-sgdhabitat", () => ({ status: 200, body: { default_branch: "master" } })],
    ]);

    const result = await makeService(baseUrl).provisionRepository(
      baseRequest({ onRepositoryCreated: (url) => Promise.resolve(void createdUrls.push(url)) }),
    );
    expect(result).toEqual({ gitUrl: EXPECTED_GIT_URL, initialCommitSha: COMMIT_SHA });
    expect(createdUrls).toEqual([EXPECTED_GIT_URL]);
    const commitCall = calls.find((c) => c.url.endsWith("/git/commits"));
    expect((commitCall?.body as { parents?: string[] }).parents).toEqual([BOOTSTRAP_SHA]);
    expect(calls.some((c) => JSON.stringify(c.body ?? {}).includes('"force":true'))).toBe(false);
  });

  it("025 AC-01 AC-07 falls back to /user/repos when org is 404 and login matches, and rejects owner mismatch", async () => {
    const { baseUrl } = await startRouteMock([
      ["/git/ref/heads/master", () => ({ status: 200, body: { object: { sha: BOOTSTRAP_SHA } } })],
      [GET_REPOS, () => ({ status: 404, body: {} })],
      [POST_ORGS, () => ({ status: 404, body: {} })],
      ["GET /user", () => ({ status: 200, body: { login: "javier-mas" } })],
      ["POST /user/repos", () => ({ status: 201, body: { default_branch: "master" } })],
      ["/git/blobs", () => ({ status: 201, body: { sha: "b1" } })],
      ["/git/trees", () => ({ status: 201, body: { sha: "t1" } })],
      ["/git/commits", () => ({ status: 201, body: { sha: COMMIT_SHA } })],
      ["PATCH /repos/", () => ({ status: 200, body: {} })],
      ["/git/refs", () => ({ status: 201, body: {} })],
    ]);

    const service = makeService(baseUrl);
    await expect(service.provisionRepository(baseRequest({ githubOwner: "Javier-MAS" }))).resolves.toMatchObject({
      gitUrl: "https://github.com/Javier-MAS/mcp-enaex-sgdhabitat.git",
    });
    await expect(service.provisionRepository(baseRequest({ githubOwner: "other-org" }))).rejects.toMatchObject({
      code: "github_unauthorized",
      httpStatus: 502,
    });
  });

  it("025 AC-02 AC-03 verifies wrapper pre-flight, polls generated ref, and blocks tampered templates before /generate", async () => {
    const wrapper = new StarterBlueprintService().loadStarterFiles().find((f) => f.path === GOLDEN_WRAPPER_PATH)?.content ?? "";
    const encodedValid = Buffer.from(wrapper, "utf8").toString("base64");
    const encodedTampered = Buffer.from(`${wrapper}\n// tampered`, "utf8").toString("base64");
    let refAttempts = 0;

    const { baseUrl, calls } = await startRouteMock([
      ["/repos/MAS-Consultores/bad-tpl/contents/", () => ({ status: 200, body: { content: encodedTampered, encoding: "base64" } })],
      ["/contents/", () => ({ status: 200, body: { content: encodedValid, encoding: "base64" } })],
      ["/git/ref/heads/main", () => {
        refAttempts += 1;
        return refAttempts < 2 ? { status: 409, body: {} } : { status: 200, body: { object: { sha: COMMIT_SHA } } };
      }],
      ["GET /repos/MAS-Consultores/mcp-enaex-sgdhabitat", () => ({ status: 404, body: {} })],
      ["POST /repos/MAS-Consultores/good-tpl/generate", () => ({ status: 201, body: { default_branch: "main" } })],
      ["/git/refs", () => ({ status: 201, body: {} })],
      ["PATCH /repos/", () => ({ status: 200, body: {} })],
    ]);

    const service = makeService(baseUrl);
    await expect(
      service.provisionRepository(baseRequest({ templateMode: "github_template", templateRepo: "MAS-Consultores/bad-tpl" })),
    ).rejects.toMatchObject({ code: "template_non_compliant", httpStatus: 422 });
    expect(calls.some((c) => c.url.endsWith("/generate"))).toBe(false);

    const ok = await service.provisionRepository(
      baseRequest({ templateMode: "github_template", templateRepo: "MAS-Consultores/good-tpl" }),
    );
    expect(ok.initialCommitSha).toBe(COMMIT_SHA);
    expect(refAttempts).toBe(2);
  });

  it("025 AC-04 AC-07 fails closed on existing 200, unauthorized 401, rate-limit 429, 500, and 302 redirect", async () => {
    let preflightStatus = 200;
    const { baseUrl } = await startRouteMock([[GET_REPOS, () => ({ status: preflightStatus, body: {} })]]);
    const service = makeService(baseUrl);

    await expect(service.provisionRepository(baseRequest())).rejects.toMatchObject({
      code: "github_repo_already_exists",
      httpStatus: 409,
      remoteRepoUrl: EXPECTED_GIT_URL,
    });

    preflightStatus = 401;
    await expect(service.provisionRepository(baseRequest())).rejects.toMatchObject({ code: "github_unauthorized", httpStatus: 502 });

    preflightStatus = 429;
    await expect(service.provisionRepository(baseRequest())).rejects.toMatchObject({ code: "github_rate_limited", httpStatus: 504 });

    preflightStatus = 500;
    await expect(service.provisionRepository(baseRequest())).rejects.toMatchObject({ code: "github_remote_failed", httpStatus: 502 });

    preflightStatus = 302;
    await expect(service.provisionRepository(baseRequest())).rejects.toBeInstanceOf(ProvisioningRemoteError);
  });

  it("025 AC-01 AC-07 encodes slash branches per segment and preserves remoteRepoUrl on malformed 201", async () => {
    const { baseUrl, calls } = await startRouteMock([
      ["GET /repos/MAS-Consultores/mcp-enaex-sgdhabitat/git/ref/heads/release/v1", () => ({ status: 200, body: { object: { sha: BOOTSTRAP_SHA } } })],
      [GET_REPOS, () => ({ status: 404, body: {} })],
      [POST_ORGS, () => ({ status: 201, body: { default_branch: "release/v1" } })],
      ["POST /repos/MAS-Consultores/mcp-enaex-sgdhabitat/git/blobs", () => ({ status: 201, body: { sha: COMMIT_SHA } })],
      ["POST /repos/MAS-Consultores/mcp-enaex-sgdhabitat/git/trees", () => ({ status: 201, body: { sha: COMMIT_SHA } })],
      ["POST /repos/MAS-Consultores/mcp-enaex-sgdhabitat/git/commits", () => ({ status: 201, body: { sha: COMMIT_SHA } })],
      ["PATCH /repos/MAS-Consultores/mcp-enaex-sgdhabitat/git/refs/heads/release/v1", () => ({ status: 200, body: {} })],
      ["POST /repos/MAS-Consultores/mcp-enaex-sgdhabitat/git/refs", () => ({ status: 201, body: {} })],
      ["PATCH /repos/MAS-Consultores/mcp-enaex-sgdhabitat", () => ({ status: 200, body: {} })],
    ]);
    const service = makeService(baseUrl);
    await service.provisionRepository(
      baseRequest({ productionBranch: "release/v1", integrationBranch: "testing/v1" }),
    );
    expect(calls.some((c) => c.url.includes("/git/ref/heads/release/v1"))).toBe(true);
    expect(calls.some((c) => c.url.includes("/git/refs/heads/release/v1"))).toBe(true);
    expect(calls.some((c) => c.url.includes("%2F"))).toBe(false);

    const malformed = await startRouteMock([
      [GET_REPOS, () => ({ status: 404, body: {} })],
      [POST_ORGS, () => ({ status: 201, body: { unexpected: true } })],
    ]);
    await expect(makeService(malformed.baseUrl).provisionRepository(baseRequest())).rejects.toMatchObject({
      code: "remote_init_failed",
      httpStatus: 502,
      remoteRepoUrl: EXPECTED_GIT_URL,
    });
  });

  it("025 O-4 pins provisioning to https://api.github.com only in deployed environments", () => {
    const mock = "http://127.0.0.1:9999";
    const pinned = "https://api.github.com";
    expect(provisioningApiBaseUrl(mock, "test", "test")).toBe(mock);
    expect(provisioningApiBaseUrl(mock, "development", "dev")).toBe(mock);
    expect(provisioningApiBaseUrl(mock, "production", "prod")).toBe(pinned);
    expect(provisioningApiBaseUrl(mock, "development", "staging")).toBe(pinned);
    expect(provisioningApiBaseUrl(mock, undefined, "production")).toBe(pinned);
  });
});
