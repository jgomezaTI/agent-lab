import { isSafeGitUrl, normalizedGitUrl } from "@agentlab/contracts/clients";
import { allowedHostSchema, hostAllowed } from "@agentlab/contracts/vault";
import { describe, expect, it } from "vitest";

const GITHUB = "github.com";
const BACKSLASH_AT = "https://github.com\\@evil.test/x.git";
const CUSTOM_PORT_HOST = "git.example.cl:8443";

describe("N2/N8 git URL and allowed host hardening", () => {
  it("N2 rejects parser-differential git URLs: backslash, userinfo, whitespace, control characters, fragments", () => {
    const unsafe = [
      BACKSLASH_AT,
      "https://github.com\\evil.test/x.git",
      "https://token@github.com/x.git",
      "https://user:pw@github.com/x.git",
      "https://github.com/a b.git",
      "https://github.com/a\u0000b.git",
      "https://github.com/a.git#frag",
      "http://github.com/a.git",
      "not a url",
    ];
    for (const url of unsafe) expect(isSafeGitUrl(url), url).toBe(false);
    expect(normalizedGitUrl(BACKSLASH_AT)).toBeNull();
  });

  it("N2 hands git the normalized href (lowercase host, default port dropped)", () => {
    expect(normalizedGitUrl("HTTPS://GitHub.COM:443/Org/Repo.git")).toBe("https://github.com/Org/Repo.git");
  });

  it("N2 hostAllowed compares the parsed host and refuses unsafe URLs outright", () => {
    expect(hostAllowed("https://github.com/a.git", GITHUB)).toBe(true);
    expect(hostAllowed("https://GITHUB.com/a.git", GITHUB)).toBe(true);
    expect(hostAllowed(BACKSLASH_AT, GITHUB)).toBe(false);
    expect(hostAllowed(BACKSLASH_AT, "evil.test")).toBe(false);
    expect(hostAllowed("https://github.com@evil.test/x.git", "evil.test")).toBe(false);
    expect(hostAllowed("https://git.example.cl:8443/a.git", "git.example.cl")).toBe(false);
    expect(hostAllowed("https://git.example.cl:8443/a.git", CUSTOM_PORT_HOST)).toBe(true);
    expect(hostAllowed("https://github.com/a.git", null)).toBe(false);
  });

  it("N8 allowedHost normalizes case and rejects IP literals, localhost and internal names", () => {
    expect(allowedHostSchema.parse(" GitHub.COM ")).toBe(GITHUB);
    expect(allowedHostSchema.parse(CUSTOM_PORT_HOST)).toBe(CUSTOM_PORT_HOST);
    for (const host of ["127.0.0.1", "10.0.0.1:8443", "2130706433", "0x7f000001", "localhost", "api.localhost", "nas.local", "git.internal", "router.home.arpa", "[::1]"]) {
      expect(allowedHostSchema.safeParse(host).success, host).toBe(false);
    }
  });
});
