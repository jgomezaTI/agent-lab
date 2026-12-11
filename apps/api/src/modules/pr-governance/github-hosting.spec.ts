import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { GitHubHosting } from "./github-hosting.service.js";
import { HostingError } from "./pr-governance.token.js";

async function github(handler: (path: string, method: string) => { status: number; body: unknown }): Promise<{ hosting: GitHubHosting; close: () => void; seen: string[] }> {
  const seen: string[] = [];
  const server: Server = createServer((req, res) => {
    seen.push(`${req.method ?? ""} ${req.url ?? ""} ${req.headers.authorization ?? ""}`);
    const reply = handler(req.url ?? "", req.method ?? "");
    res.writeHead(reply.status, { "content-type": "application/json" });
    res.end(JSON.stringify(reply.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const config = { get: () => `http://127.0.0.1:${String(port)}` };
  return { hosting: new GitHubHosting(config as never), close: () => server.close(), seen };
}

const PR_REQUEST = { repositoryUrl: "https://github.com/MAS-Fixture/demo.git", token: "fixture-token", head: "feature/agentlab-x-0a1b2c3d", base: "testing", title: "t", body: "b" };

describe("015/AC-06 GitHub adapter (local fake server, no network)", () => {
  // covers: AC-06
  it("AC-06 reuses an open PR for the same head, otherwise creates a draft", async () => {
    const existing = await github(() => ({ status: 200, body: [{ number: 7, html_url: "https://github.com/MAS-Fixture/demo/pull/7", base: { ref: "testing" } }] }));
    expect(await existing.hosting.openPullRequest(PR_REQUEST)).toEqual({ number: 7, url: "https://github.com/MAS-Fixture/demo/pull/7" });
    expect(existing.seen[0]).toBe("GET /repos/MAS-Fixture/demo/pulls?state=open&head=MAS-Fixture%3Afeature%2Fagentlab-x-0a1b2c3d&base=testing Bearer fixture-token");
    existing.close();
    const fresh = await github((_path, method) => (method === "GET" ? { status: 200, body: [] } : { status: 201, body: { number: 8, html_url: "https://github.com/MAS-Fixture/demo/pull/8" } }));
    expect(await fresh.hosting.openPullRequest(PR_REQUEST)).toEqual({ number: 8, url: "https://github.com/MAS-Fixture/demo/pull/8" });
    fresh.close();
  });

  it("AC-06 maps auth, server and shape errors; refuses non-GitHub URLs and missing tokens", async () => {
    const denied = await github(() => ({ status: 401, body: {} }));
    await expect(denied.hosting.openPullRequest(PR_REQUEST)).rejects.toEqual(new HostingError("hosting_unauthorized"));
    denied.close();
    const broken = await github(() => ({ status: 500, body: {} }));
    await expect(broken.hosting.openPullRequest(PR_REQUEST)).rejects.toEqual(new HostingError("hosting_failed"));
    broken.close();
    const odd = await github((_path, method) => (method === "GET" ? { status: 200, body: [] } : { status: 201, body: { nope: 1 } }));
    await expect(odd.hosting.openPullRequest(PR_REQUEST)).rejects.toEqual(new HostingError("hosting_failed"));
    odd.close();
    await expect(odd.hosting.openPullRequest(PR_REQUEST)).rejects.toEqual(new HostingError("hosting_failed"));
    await expect(odd.hosting.openPullRequest({ ...PR_REQUEST, repositoryUrl: "https://gitlab.com/a/b.git" })).rejects.toEqual(new HostingError("unsupported_host"));
    await expect(odd.hosting.openPullRequest({ ...PR_REQUEST, token: null })).rejects.toEqual(new HostingError("hosting_unauthorized"));
  });

  it("015/B5 an open PR from the same head to another base is not reused", async () => {
    const other = await github((_path, method) =>
      method === "GET"
        ? { status: 200, body: [{ number: 3, html_url: "https://github.com/MAS-Fixture/demo/pull/3", base: { ref: "master" } }] }
        : { status: 201, body: { number: 9, html_url: "https://github.com/MAS-Fixture/demo/pull/9" } },
    );
    expect(await other.hosting.openPullRequest(PR_REQUEST)).toEqual({ number: 9, url: "https://github.com/MAS-Fixture/demo/pull/9" });
    other.close();
  });

  it("015/B6 a PR URL that is not https is rejected; unsupported hosts fail before any push", async () => {
    const plain = await github((_path, method) => (method === "GET" ? { status: 200, body: [] } : { status: 201, body: { number: 4, html_url: "javascript:alert(1)" } }));
    await expect(plain.hosting.openPullRequest(PR_REQUEST)).rejects.toEqual(new HostingError("hosting_failed"));
    plain.close();
    expect(() => {
      plain.hosting.assertSupported("https://gitlab.com/a/b.git");
    }).toThrow(new HostingError("unsupported_host"));
    expect(() => {
      plain.hosting.assertSupported(PR_REQUEST.repositoryUrl);
    }).not.toThrow();
  });
});
