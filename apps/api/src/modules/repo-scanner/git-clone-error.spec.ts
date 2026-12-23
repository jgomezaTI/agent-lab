import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Logger } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { TenantAccessService } from "../authz/index.js";
import { EndpointAnalyzer } from "./endpoint-analyzers.service.js";
import { SystemGitCheckout } from "./git-checkout.service.js";
import { RepoIndexer } from "./repo-index.service.js";
import { RepoScannerService } from "./repo-scanner.service.js";
import { classifyGitCloneFailure } from "./repo-scanner.token.js";
import { ScanSlots } from "./scan-slots.service.js";
import { ToolContractAnalyzer } from "./tool-contract.service.js";

const base = { isKilled: false, signal: null, code: null };
const CUSTOMER_ID = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-10T12:00:00Z");

describe("026 AC-11 classifyGitCloneFailure diagnostic codes", () => {
  it("026 AC-11 maps git clone failure stderr/timeout/auth to specific diagnostic codes", () => {
    expect(classifyGitCloneFailure({ ...base, stderr: "fatal: could not read Username for 'https://github.com'", hasToken: false })).toBe("repo_auth_required");
    expect(classifyGitCloneFailure({ ...base, stderr: "fatal: Authentication failed for 'https://github.com/org/repo.git'", hasToken: true })).toBe("git_auth_failed");
    expect(classifyGitCloneFailure({ ...base, stderr: "fatal: Remote branch foo not found in upstream origin", hasToken: false })).toBe("branch_not_found");
    expect(classifyGitCloneFailure({ ...base, stderr: "fatal: repository 'https://github.com/org/missing.git' not found", hasToken: true })).toBe("repository_not_found");
    expect(classifyGitCloneFailure({ ...base, stderr: "fatal: repository 'https://github.com/org/private.git' not found", hasToken: false })).toBe("repo_auth_required");
    expect(classifyGitCloneFailure({ ...base, stderr: "fatal: unable to access 'https://github.com/org/r.git': Could not resolve host: github.com", hasToken: false })).toBe("git_host_unreachable");
    expect(classifyGitCloneFailure({ ...base, stderr: "", isKilled: true, hasToken: false })).toBe("clone_timeout");
    expect(classifyGitCloneFailure({ ...base, stderr: "unexpected error", hasToken: false })).toBe("clone_failed");
  });

  it("026 AC-11 neither persisted snapshot nor repo_scanner.checkout_failed log leaks stderr, tokens or local paths", async () => {
    const bin = mkdtempSync(join(tmpdir(), "agentlab-fake-git-leak-"));
    const script = join(bin, "git");
    const fakePat = ["gh", "p_", "SuperSecretPatToken1234567890"].join("");
    const localSecretPath = "/tmp/agentlab-private-checkout-dir-999";
    writeFileSync(
      script,
      `#!/bin/sh\necho "fatal: Authentication failed for 'https://${fakePat}@github.com/org/private.git' at ${localSecretPath}" >&2\nexit 128\n`,
    );
    chmodSync(script, 0o755);
    const publicDns = () => Promise.resolve([{ address: "93.184.216.34", family: 4 }]);
    const snapshots: Record<string, unknown>[] = [];
    const repo = {
      id: "r1",
      customerId: CUSTOMER_ID,
      productId: "p1",
      repoRole: "mcp_server",
      gitUrl: "https://github.com/org/private.git",
      productionBranch: "master",
      integrationBranch: "testing",
      allowedPaths: [],
      forbiddenPaths: ["secrets"],
      secretRefId: "s1",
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
      { requireActive: () => Promise.resolve(repo), markScanned: () => Promise.resolve() } as never,
      { revealForGit: () => Promise.resolve({ kind: "token", token: fakePat }) } as never,
      { upsertDiscovered: () => Promise.resolve([]) } as never,
      { record: () => Promise.resolve() } as never,
      new SystemGitCheckout({ get: () => script } as never, publicDns),
      new RepoIndexer(),
      new EndpointAnalyzer(),
      new ToolContractAnalyzer(),
      { uuid: () => "snap-1", bytes: () => Buffer.alloc(0) },
      { run: (work: () => Promise<unknown>) => work() } as never,
      new ScanSlots(2),
    );
    const tenant = await new TenantAccessService({ customerIdsFor: () => Promise.resolve([CUSTOMER_ID]), grant: () => Promise.resolve() } as never).contextFor(
      { sub: "u1", scopes: ["repositorios:escanear", "repositorios:ver"] },
      "rid",
    );
    const warnSpy = vi.spyOn(Logger, "warn").mockImplementation(() => undefined);
    try {
      const view = await service.scan(tenant, "r1", "master");
      expect(view.status).toBe("failed");
      expect(view.diagnostics.code).toBe("git_auth_failed");
      const snapshotDump = JSON.stringify({ view, snapshots });
      expect(snapshotDump).not.toContain(fakePat);
      expect(snapshotDump).not.toContain(localSecretPath);
      expect(snapshotDump).not.toContain("Authentication failed");
      const warnDump = JSON.stringify(warnSpy.mock.calls);
      expect(warnDump).toContain("repo_scanner.checkout_failed");
      expect(warnDump).toContain("git_auth_failed");
      expect(warnDump).not.toContain(fakePat);
      expect(warnDump).not.toContain(localSecretPath);
      expect(warnDump).not.toContain("Authentication failed");
    } finally {
      warnSpy.mockRestore();
    }
  });
});
