import { gitUrlSchema, isSafeGitUrl, normalizedGitUrl } from "@agentlab/contracts/clients";
import { isPrivateGitHost } from "@agentlab/contracts/vault";
import { describe, expect, it } from "vitest";
import { SystemGitCheckout } from "./git-checkout.service.js";
import { assertPublicGitHost, isPrivateIp } from "./git-host-dns.token.js";

const METADATA_IP = "169.254.169.254";
const PUBLIC_IPV4 = "93.184.216.34";
const PUBLIC_IPV6 = "2606:2800:220:1:248:1893:25c8:1946";

describe("git URL and DNS SSRF protection (026 AC-11)", () => {
  it("rejects private hosts, IPv4/IPv6 literals and internal names on public git URLs", () => {
    for (const host of ["localhost", "localhost.", "127.0.0.1", METADATA_IP, "10.0.0.1", "[::1]", "[fe80::1]", "api.internal", "svc.local"]) {
      expect(isPrivateGitHost(host)).toBe(true);
      expect(isSafeGitUrl(`https://${host}/org/repo.git`)).toBe(false);
      expect(normalizedGitUrl(`https://${host}/org/repo.git`)).toBeNull();
      expect(gitUrlSchema.safeParse(`https://${host}/org/repo.git`).success).toBe(false);
    }
    expect(isSafeGitUrl("https://github.com/org/repo.git")).toBe(true);
    expect(isSafeGitUrl("https://git.example.cl:8443/org/repo.git")).toBe(true);
  });

  it("rejects non-public IPv4, IPv6 and IPv4-mapped IPv6 DNS answers before cloning", async () => {
    for (const ip of ["127.0.0.1", "10.0.0.5", METADATA_IP, "172.16.0.1", "192.168.1.1", "::1", "fc00::1", "fe80::1", "::ffff:127.0.0.1", `::ffff:${METADATA_IP}`]) {
      expect(isPrivateIp(ip)).toBe(true);
    }
    expect(isPrivateIp(PUBLIC_IPV4)).toBe(false);
    expect(isPrivateIp(PUBLIC_IPV6)).toBe(false);

    const privateDns = new SystemGitCheckout({ get: () => "/usr/bin/git" } as never, () =>
      Promise.resolve([{ address: PUBLIC_IPV4, family: 4 }, { address: METADATA_IP, family: 4 }]),
    );
    await expect(privateDns.checkout({ url: "https://x.test/a.git", ref: "main", token: null })).rejects.toThrow("git_host_not_allowed");

    const emptyDns = new SystemGitCheckout({ get: () => "/usr/bin/git" } as never, () => Promise.resolve([]));
    await expect(emptyDns.checkout({ url: "https://x.test/a.git", ref: "main", token: null })).rejects.toThrow("git_host_unreachable");
  });

  it("pins validated public IPv4 and IPv6 addresses into http.curloptResolve to mitigate DNS rebinding", async () => {
    const pinnedV4 = await assertPublicGitHost("https://github.com/org/repo.git", () =>
      Promise.resolve([{ address: PUBLIC_IPV4, family: 4 }]),
    );
    expect(pinnedV4.curloptResolve).toBe(`github.com:443:${PUBLIC_IPV4}`);

    const pinnedCustom = await assertPublicGitHost("https://git.example.cl:8443/org/repo.git", () =>
      Promise.resolve([{ address: PUBLIC_IPV4, family: 4 }, { address: PUBLIC_IPV6, family: 6 }]),
    );
    expect(pinnedCustom.curloptResolve).toBe(`git.example.cl:8443:${PUBLIC_IPV4},[${PUBLIC_IPV6}]`);
  });

  it("builds http.curloptResolve for public IPv6 addresses and rejects non-https URLs", async () => {
    const resolver = () => Promise.resolve([{ address: "2606:50c0:8000::153", family: 6 }]);
    const defaultPortResult = await assertPublicGitHost("https://gitlab.com/org/repo.git", resolver);
    expect(defaultPortResult.curloptResolve).toBe("gitlab.com:443:[2606:50c0:8000::153]");

    const customPortResult = await assertPublicGitHost("https://gitlab.com:8443/org/repo.git", resolver);
    expect(customPortResult.curloptResolve).toBe("gitlab.com:8443:[2606:50c0:8000::153]");

    await expect(assertPublicGitHost("http://gitlab.com/org/repo.git", resolver)).rejects.toThrow(/git_host_not_allowed/);
  });
});
