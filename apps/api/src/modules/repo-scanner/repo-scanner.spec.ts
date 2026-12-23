import { execFile } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TenantAccessService, type TenantContext } from "../authz/index.js";
import { EndpointAnalyzer } from "./endpoint-analyzers.service.js";
import { SystemGitCheckout } from "./git-checkout.service.js";
import { DEFAULT_INDEX_LIMITS, looksBinary, pathAllowed, RepoIndexer } from "./repo-index.service.js";
import { RepoScannerController } from "./repo-scanner.controller.js";
import { RepoScannerRepository } from "./repo-scanner.repository.js";
import { RepoScannerService } from "./repo-scanner.service.js";
import { cloneArgs, gitEnvironment, type GitCheckoutPort } from "./repo-scanner.token.js";
import { ScanSlots } from "./scan-slots.service.js";
import { contractChecks, ToolContractAnalyzer } from "./tool-contract.service.js";

const GIT_URL = "https://x.test/a.git";
const A = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-10T12:00:00Z");
const GOOD = `import { z } from "zod";
export default defineSecureMasMcpTool({ name: "moodle_users_list", riskTier: "read_only", templateVersion: "1.0.0", input: z.object({}) });
`;

function tree(files: Record<string, string | Buffer>): string {
  const root = mkdtempSync(join(tmpdir(), "agentlab-unit-scan-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

describe("AC-05 repository indexer reads text only", () => {
  it("AC-05 applies forbidden/allowed prefixes", () => {
    expect(pathAllowed("secrets/a.ts", { allowedPaths: [], forbiddenPaths: ["secrets/"] })).toBe(false);
    expect(pathAllowed("src/a.ts", { allowedPaths: ["src"], forbiddenPaths: [] })).toBe(true);
    expect(pathAllowed("src", { allowedPaths: ["src/app"], forbiddenPaths: [] })).toBe(true);
    expect(pathAllowed("lib/a.ts", { allowedPaths: ["src"], forbiddenPaths: [] })).toBe(false);
    expect(looksBinary(Buffer.from([1, 0, 2]))).toBe(true);
  });

  it("AC-05 skips symlinks, binaries, large files and vendored folders", async () => {
    const root = tree({
      "tools/core/a.ts": GOOD,
      "bin/blob.bin": Buffer.from([0, 0, 1]),
      "big/huge.txt": "x".repeat(1_048_577),
      "node_modules/pkg/index.js": "x",
      "secrets/key.txt": "x",
    });
    symlinkSync("/etc/hostname", join(root, "escape"));
    const index = await new RepoIndexer().index(root, { allowedPaths: [], forbiddenPaths: ["secrets"] });
    expect(index.files.map((file) => file.path)).toEqual(["tools/core/a.ts"]);
    expect(index.diagnostics).toEqual({ code: null, skippedSymlinks: 1, skippedBinaries: 1, skippedForbidden: 1, skippedLarge: 1 });
  });

  it("AC-05 stops at the file and total byte caps with a diagnostic", async () => {
    const root = tree({ "a.txt": "a".repeat(40), "b.txt": "b".repeat(40), "c.txt": "c".repeat(40) });
    const rules = { allowedPaths: [], forbiddenPaths: [] };
    const bytes = await new RepoIndexer().index(root, rules, { ...DEFAULT_INDEX_LIMITS, maxTotalBytes: 100 });
    expect(bytes.diagnostics.code).toBe("byte_limit_exceeded");
    expect(bytes.files.map((file) => file.path)).toEqual(["a.txt", "b.txt"]);
    const files = await new RepoIndexer().index(root, rules, { ...DEFAULT_INDEX_LIMITS, maxFiles: 1 });
    expect(files.diagnostics.code).toBe("file_limit_exceeded");
    expect(DEFAULT_INDEX_LIMITS.maxTotalBytes).toBe(50 * 1024 * 1024);
  });
});

describe("AC-05 static analyzers", () => {
  it("AC-05 discovers endpoints for CakePHP, Moodle, NestJS, Express and Python", () => {
    const found = new EndpointAnalyzer().discover([
      { path: "app/Controller/UserProfilesController.php", content: "public function beforeFilter() {}\npublic function index() {}" },
      { path: "db/services.php", content: "  'local_x_get' => [" },
      { path: "src/a.controller.ts", content: '@Controller()\n@Get("/")\n@Delete()\n' },
      { path: "src/routes.mjs", content: "app.post('/login', h)" },
      { path: "app.py", content: "@bp.route('/x')" },
      { path: "README.md", content: "router.get('/nope')" },
    ]);
    expect(found.map((item) => `${item.kind} ${item.method} ${item.path} ${String(item.line)}`)).toEqual([
      "cakephp2 ANY /user_profiles/index 2",
      "moodle_service WS local_x_get 1",
      "nestjs GET / 2",
      "nestjs DELETE / 3",
      "express POST /login 1",
      "python ANY /x 1",
    ]);
  });

  it("AC-05 flags SAST, secrets, dependencies, limits and dry-run per tool", () => {
    expect(Object.values(contractChecks(GOOD)).every(Boolean)).toBe(true);
    const token = ["gh", "p_", "a".repeat(36)].join("");
    const bad = contractChecks(`import x from "left-pad";\nconst t = "${token}";\neval("1");\nexport const tool = { riskTier: "write_reversible", timeoutMs: 60_000, maxRecords: 500, maskPii: false };`);
    expect(bad).toMatchObject({
      usesGoldenWrapper: false,
      zodSchema: false,
      timeoutWithinLimit: false,
      maxRecordsWithinLimit: false,
      piiMaskedAudit: false,
      dryRunForWrites: false,
      dependencyAllowlist: false,
      sastClean: false,
      secretScanClean: false,
    });
  });

  it("AC-05 SAST flags raw SQL concatenation and unencoded URL segments", () => {
    const flagged = [
      "await prisma.$queryRawUnsafe(sql);",
      'const q = "SELECT * FROM users WHERE id = " + input.id;',
      "const q = `SELECT name FROM users WHERE id = ${input.id}`;",
      "const q = `DELETE FROM users WHERE id = ${id}`;",
      "const url = `https://moodle.test/webservice/${input.fn}`;",
      "const path = `/api/users/${input.id}/roles`;",
      "const url = `${base}/users/${input.id}`;",
    ];
    for (const line of flagged) expect(contractChecks(`${GOOD}${line}\n`).sastClean, line).toBe(false);
    const clean = [
      "const url = `https://moodle.test/users/${encodeURIComponent(input.id)}`;",
      "const url = `${base}/users/${encodeURIComponent(input.id)}`;",
      "const label = `${prefix} ready`;",
      "const rows = await prisma.$queryRaw`SELECT name FROM users WHERE id = ${input.id}`;",
      'const label = "Select a user";',
    ];
    for (const line of clean) expect(contractChecks(`${GOOD}${line}\n`).sastClean, line).toBe(true);
  });

  it("AC-05 finds tools in tools/core and tools/custom only, deduplicated by name", () => {
    const tools = new ToolContractAnalyzer().discover([
      { path: "tools/core/users-list.ts", content: GOOD },
      { path: "tools/core/users-list.test.ts", content: GOOD },
      { path: "tools/custom/my-tool.ts", content: "export const x = 1;" },
      { path: "tools/custom/dup.ts", content: GOOD },
      { path: "src/tools/core/x.ts", content: GOOD },
    ]);
    expect(tools.map((tool) => [tool.toolName, tool.category, tool.isCompliant])).toEqual([
      ["moodle_users_list", "custom", true],
      ["my_tool", "custom", false],
    ]);
  });
});

describe("AC-05 git checkout adapter", () => {
  it("AC-05 clone flags disable hooks and credentials never reach argv", () => {
    const args = cloneArgs(GIT_URL, "testing", "/tmp/t");
    expect(args).toEqual(expect.arrayContaining(["core.hooksPath=/dev/null", "http.followRedirects=false", "--depth", "1", "--", GIT_URL]));
    const childEnv = gitEnvironment("/tmp/h", { url: GIT_URL, token: "tok-123" });
    expect(JSON.stringify(args)).not.toContain("tok-123");
    expect(childEnv["GIT_CONFIG_VALUE_3"]).toMatch(/^Authorization: Basic /);
    expect(gitEnvironment("/tmp/h", null)["GIT_CONFIG_COUNT"]).toBe("3");
  });

  it("N8 the credential header is scoped to the clone URL origin, never global", () => {
    const childEnv = gitEnvironment("/tmp/h", { url: "https://git.example.cl:8443/org/repo.git", token: "t" });
    expect(childEnv["GIT_CONFIG_KEY_3"]).toBe("http.https://git.example.cl:8443/.extraHeader");
    expect(gitEnvironment("/tmp/h", { url: GIT_URL, token: "t" })["GIT_CONFIG_KEY_3"]).toBe("http.https://x.test/.extraHeader");
  });

  it("N8 git does not follow a redirect, so the credential never reaches the redirect target", async () => {
    const seen: IncomingMessage[] = [];
    const target = await listen(createServer((request, response) => (seen.push(request), response.writeHead(404).end())));
    const origin = await listen(createServer((_request, response) => response.writeHead(302, { location: `http://127.0.0.1:${String(port(target))}/stolen.git/info/refs` }).end()));
    const url = `http://127.0.0.1:${String(port(origin))}/repo.git`;
    const root = mkdtempSync(join(tmpdir(), "agentlab-redirect-"));
    const result = await new Promise<Error | null>((resolve) => {
      execFile("git", cloneArgs(url, "main", join(root, "c")), { env: gitEnvironment(root, { url, token: "tok-redirect" }), timeout: 20_000 }, resolve);
    });
    await Promise.all([close(origin), close(target)]);
    expect(result).not.toBeNull();
    expect(seen).toHaveLength(0);
  });

  it("AC-05 rejects non-https URLs and reports clone failures; succeeds with a fake git", async () => {
    const bin = mkdtempSync(join(tmpdir(), "agentlab-fake-git-"));
    const script = join(bin, "git");
    writeFileSync(script, '#!/bin/sh\nfor last; do :; done\ncase "$*" in *rev-parse*) echo 0123456789abcdef0123456789abcdef01234567;; *clone*) mkdir -p "$last";; esac\n');
    chmodSync(script, 0o755);
    const publicDns = () => Promise.resolve([{ address: "93.184.216.34", family: 4 }]);
    const ok = new SystemGitCheckout({ get: () => script } as never, publicDns);
    await expect(ok.checkout({ url: "file:///tmp/x", ref: "testing", token: null })).rejects.toThrow("git_host_not_allowed");
    const checkout = await ok.checkout({ url: GIT_URL, ref: "testing", token: "t" });
    expect(checkout.commitSha).toHaveLength(40);
    await checkout.dispose();
    const broken = new SystemGitCheckout({ get: () => "/nonexistent/git" } as never, publicDns);
    await expect(broken.checkout({ url: GIT_URL, ref: "testing", token: null })).rejects.toThrow("clone_failed");
  });
});

function tenant(): Promise<TenantContext> {
  const scopes = { customerIdsFor: () => Promise.resolve([A]), grant: () => Promise.resolve() };
  return new TenantAccessService(scopes as never).contextFor({ sub: "u1", scopes: ["repositorios:escanear", "repositorios:ver"] }, "rid");
}

type Credential = { kind: "token"; token: string } | { kind: "unavailable" } | { kind: "host_mismatch" };

function scanner(options: { checkout: GitCheckoutPort; secretRefId?: string | null; credential?: Credential; role?: string; gitUrl?: string; slots?: ScanSlots }) {
  const snapshots: Record<string, unknown>[] = [];
  const audits: Record<string, unknown>[] = [];
  const marked: unknown[] = [];
  const repo = {
    id: "r1", customerId: A, productId: "p1", repoRole: options.role ?? "mcp_server", gitUrl: options.gitUrl ?? GIT_URL,
    productionBranch: "master", integrationBranch: "testing", allowedPaths: [], forbiddenPaths: ["secrets"], secretRefId: options.secretRefId ?? null,
  };
  const store = {
    create: (row: Record<string, unknown>) => {
      snapshots.push(row);
      const { discoveredEndpoints, diagnostics, ...rest } = row;
      return Promise.resolve({ ...rest, discoveredEndpointsJson: discoveredEndpoints, diagnosticsJson: diagnostics, createdAt: NOW });
    },
    listForRepository: () => Promise.resolve([]),
  };
  const service = new RepoScannerService(
    store as never,
    { requireActive: () => Promise.resolve(repo), markScanned: (...args: unknown[]) => Promise.resolve(marked.push(args)) } as never,
    { revealForGit: () => Promise.resolve(options.credential ?? { kind: "unavailable" }) } as never,
    { upsertDiscovered: () => Promise.resolve([{ id: "t1", customerId: A, toolName: "moodle_users_list", category: "core", contractCompliance: { isCompliant: true } }]) } as never,
    { record: (row: Record<string, unknown>) => Promise.resolve(audits.push(row)) } as never,
    options.checkout,
    new RepoIndexer(),
    new EndpointAnalyzer(),
    new ToolContractAnalyzer(),
    { uuid: () => "snap-1", bytes: () => Buffer.alloc(0) },
    { run: (work: () => Promise<unknown>) => work() } as never,
    options.slots ?? new ScanSlots(2),
  );
  return { service, snapshots, audits, marked };
}

describe("AC-05 scanner orchestration", () => {
  const root = tree({ "tools/core/users.ts": GOOD });
  const checkout: GitCheckoutPort = { checkout: () => Promise.resolve({ dir: root, commitSha: "c".repeat(40), dispose: () => Promise.resolve() }) };

  it("AC-05 persists a succeeded snapshot, registers tools and audits them", async () => {
    const { service, audits, marked } = scanner({ checkout });
    const view = await service.scan(await tenant(), "r1", undefined);
    expect(view).toMatchObject({ status: "succeeded", branch: "master", discoveredToolsCount: 1, scannedFileCount: 1 });
    expect(audits[0]).toMatchObject({ eventKey: "mcp.tool_registered", correlationId: "rid" });
    expect(marked).toHaveLength(1);
    expect(await service.list(await tenant(), "r1")).toEqual([]);
  });

  it("AC-05 fails closed when the bound secret cannot be read or the clone fails", async () => {
    const noSecret = scanner({ checkout, secretRefId: "s1" });
    expect((await noSecret.service.scan(await tenant(), "r1", "testing")).diagnostics.code).toBe("secret_unavailable");
    const requests: unknown[] = [];
    const spy: GitCheckoutPort = { checkout: (request) => (requests.push(request), checkout.checkout(request)) };
    const moved = scanner({ checkout: spy, secretRefId: "s1", credential: { kind: "host_mismatch" } });
    expect((await moved.service.scan(await tenant(), "r1", undefined)).diagnostics.code).toBe("secret_host_mismatch");
    expect(requests).toHaveLength(0);
    const bound = scanner({ checkout: spy, secretRefId: "s1", credential: { kind: "token", token: "tok" } });
    expect((await bound.service.scan(await tenant(), "r1", undefined)).status).toBe("succeeded");
    expect(requests).toEqual([{ url: GIT_URL, ref: "master", token: "tok" }]);
    const failing = scanner({ checkout: { checkout: () => Promise.reject(new Error("x")) }, role: "product_app" });
    const view = await failing.service.scan(await tenant(), "r1", "main");
    expect(view).toMatchObject({ status: "failed", commitSha: null, diagnostics: { code: "clone_failed" } });
    expect(failing.marked).toHaveLength(0);
  });

  it("N2 a stored URL git could read differently never reaches git; the normalized href does", async () => {
    const requests: { url: string }[] = [];
    const spy: GitCheckoutPort = { checkout: (request) => (requests.push(request), checkout.checkout(request)) };
    const unsafe = scanner({ checkout: spy, gitUrl: "https://x.test\\@evil.test/a.git" });
    expect((await unsafe.service.scan(await tenant(), "r1", undefined)).diagnostics.code).toBe("git_host_not_allowed");
    expect(requests).toHaveLength(0);
    const mixed = scanner({ checkout: spy, gitUrl: "HTTPS://X.TEST/a.git" });
    await mixed.service.scan(await tenant(), "r1", undefined);
    expect(requests.map((request) => request.url)).toEqual([GIT_URL]);
  });

  it("N3 scans beyond the concurrency cap answer 429 scan_busy and free their slot", async () => {
    const slots = new ScanSlots(1);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow: GitCheckoutPort = { checkout: (request) => gate.then(() => checkout.checkout(request)) };
    const first = scanner({ checkout: slow, slots }).service.scan(await tenant(), "r1", undefined);
    await expect(scanner({ checkout, slots }).service.scan(await tenant(), "r1", undefined)).rejects.toMatchObject({ status: 429, response: { reason: "scan_busy" } });
    release();
    expect((await first).status).toBe("succeeded");
    expect((await scanner({ checkout, slots }).service.scan(await tenant(), "r1", undefined)).status).toBe("succeeded");
  });

  it("N3 the clone runs before the persistence transaction opens", async () => {
    const order: string[] = [];
    const tracing: GitCheckoutPort = { checkout: (request) => (order.push("clone"), checkout.checkout(request)) };
    const { service } = scanner({ checkout: tracing });
    const unitOfWork = { run: (work: () => Promise<unknown>, options: unknown) => (order.push(`tx:${JSON.stringify(options)}`), work()) };
    Object.assign(service, { unitOfWork });
    await service.scan(await tenant(), "r1", undefined);
    expect(order).toEqual(["clone", 'tx:{"maxWait":5000,"timeout":15000}']);
  });

  it("AC-05 the controller and repository delegate", async () => {
    const echo = new Proxy({}, { get: (_t, name) => () => Promise.resolve(name) });
    const controller = new RepoScannerController(echo as never);
    expect(await controller.scan(await tenant(), { id: "r1" }, {})).toBe("scan");
    expect(await controller.list(await tenant(), { id: "r1" })).toBe("list");
    const prisma = { repoScanSnapshot: { create: () => Promise.resolve({ id: "s" }), findMany: () => Promise.resolve([]) } };
    const repository = new RepoScannerRepository(prisma as never);
    expect(await repository.create({ id: "s", customerId: A, repositoryId: "r1", commitSha: null, branch: "b", scannedFileCount: 0, discoveredEndpoints: [], discoveredToolsCount: 0, status: "failed", diagnostics: {} })).toEqual({ id: "s" });
    expect(await repository.listForRepository("r1")).toEqual([]);
  });
});

function listen(server: Server): Promise<Server> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve(server);
    });
  });
}

function port(server: Server): number {
  return (server.address() as AddressInfo).port;
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => {
      resolve();
    });
  });
}
