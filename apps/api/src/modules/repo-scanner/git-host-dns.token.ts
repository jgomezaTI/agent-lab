import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { isSafeGitUrl } from "@agentlab/contracts/clients";
import { isPrivateGitHost } from "@agentlab/contracts/vault";
import { GitCheckoutError } from "./repo-scanner.token.js";

export interface ResolvedAddress {
  readonly address: string;
  readonly family: number;
}

export interface PinnedGitHost {
  readonly hostname: string;
  readonly port: string;
  readonly addresses: readonly string[];
  readonly curloptResolve: string;
}

export type DnsLookup = (hostname: string) => Promise<readonly ResolvedAddress[]>;

export const GIT_DNS_LOOKUP = Symbol("GIT_DNS_LOOKUP");

const IPV4_VERSION = 4;
const IPV6_VERSION = 6;
const DECIMAL_RADIX = 10;
const HTTPS_DEFAULT_PORT = "443";

const PRIVATE_IPV4_CIDRS: readonly string[] = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/4",
  "240.0.0.0/4",
];

const PRIVATE_IPV6_CIDRS: readonly string[] = [
  "::/128",
  "::1/128",
  "64:ff9b::/96",
  "100::/64",
  "2001:db8::/32",
  "fc00::/7",
  "fe80::/10",
  "ff00::/8",
];

function buildPrivateBlockList(): BlockList {
  const list = new BlockList();
  for (const cidr of PRIVATE_IPV4_CIDRS) {
    const [network = "", prefix = "0"] = cidr.split("/");
    list.addSubnet(network, Number.parseInt(prefix, DECIMAL_RADIX), "ipv4");
  }
  for (const cidr of PRIVATE_IPV6_CIDRS) {
    const [network = "", prefix = "0"] = cidr.split("/");
    list.addSubnet(network, Number.parseInt(prefix, DECIMAL_RADIX), "ipv6");
  }
  return list;
}

const PRIVATE_BLOCKS = buildPrivateBlockList();
const IPV4_MAPPED_PREFIX = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i;

/** True for private, loopback, link-local, multicast or otherwise non-public IPs (IPv4 and IPv6). */
export function isPrivateIp(address: string): boolean {
  const cleaned = address.trim().split("%")[0] ?? "";
  const version = isIP(cleaned);
  if (version === IPV4_VERSION) return PRIVATE_BLOCKS.check(cleaned, "ipv4");
  if (version === IPV6_VERSION) {
    const mapped = IPV4_MAPPED_PREFIX.exec(cleaned);
    if (mapped?.[1] !== undefined) return PRIVATE_BLOCKS.check(mapped[1], "ipv4");
    return PRIVATE_BLOCKS.check(cleaned, "ipv6");
  }
  return true;
}

export function defaultDnsLookup(hostname: string): Promise<readonly ResolvedAddress[]> {
  return lookup(hostname, { all: true, order: "verbatim" });
}

function formatResolveIp(address: string): string {
  return address.includes(":") ? `[${address}]` : address;
}

/** Rejects private hostnames/IPs and returns a libcurl CURLOPT_RESOLVE pin to prevent DNS rebinding. */
export async function assertPublicGitHost(urlString: string, resolve: DnsLookup = defaultDnsLookup): Promise<PinnedGitHost> {
  if (!isSafeGitUrl(urlString)) throw new GitCheckoutError("git_host_not_allowed");
  const url = new URL(urlString);
  const hostname = url.hostname.toLowerCase();
  if (isPrivateGitHost(hostname)) throw new GitCheckoutError("git_host_not_allowed");
  const resolved = await resolve(hostname).catch(() => []);
  if (resolved.some((entry) => isPrivateIp(entry.address))) {
    throw new GitCheckoutError("git_host_not_allowed");
  }
  if (resolved.length === 0) {
    throw new GitCheckoutError("git_host_unreachable");
  }
  const port = url.port !== "" ? url.port : HTTPS_DEFAULT_PORT;
  const addresses = [...new Set(resolved.map((entry) => entry.address.trim()))];
  const curloptResolve = `${hostname}:${port}:${addresses.map(formatResolveIp).join(",")}`;
  return { hostname, port, addresses, curloptResolve };
}
