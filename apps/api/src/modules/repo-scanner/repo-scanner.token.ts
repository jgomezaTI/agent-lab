/** Injection token for the checkout adapter. E2E binds a fixture adapter that clones local repositories. */
export const GIT_CHECKOUT_PORT = Symbol("GIT_CHECKOUT_PORT");

export interface CheckoutRequest {
  readonly url: string;
  readonly ref: string;
  /** Token for HTTPS basic auth. Passed through the child environment only, never argv or logs. */
  readonly token: string | null;
}

export interface Checkout {
  readonly dir: string;
  readonly commitSha: string;
  dispose(): Promise<void>;
}

export interface GitCheckoutPort {
  checkout(request: CheckoutRequest): Promise<Checkout>;
}

export const CLONE_TIMEOUT_MS = 60_000;

/**
 * Clone flags shared by the system adapter and the e2e fixture adapter: no hooks, no ext protocol,
 * no HTTP redirects (a redirect must never carry the credential header to another host), shallow.
 */
export function cloneArgs(source: string, ref: string, target: string): string[] {
  return [
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "protocol.ext.allow=never",
    "-c",
    "http.followRedirects=false",
    "clone",
    "--depth",
    "1",
    "--single-branch",
    "--no-tags",
    "--branch",
    ref,
    "--",
    source,
    target,
  ];
}

/** Credential for one clone: the header is scoped to the origin of `url`. */
export interface GitAuth {
  readonly url: string;
  readonly token: string;
}

/** Maximum scans running at once (each holds a clone on disk and a git child process). */
export const SCAN_CONCURRENCY = Symbol("SCAN_CONCURRENCY");
export const DEFAULT_SCAN_CONCURRENCY = 2;

/** Transport policy of a git child process. */
interface GitTransportPolicy {
  /** E2E fixtures only: allow `file://` and local-path remotes. Production refuses them. */
  readonly isLocalRemoteAllowed: boolean;
}

const PRODUCTION_TRANSPORT: GitTransportPolicy = { isLocalRemoteAllowed: false };

/** Config entries applied to every git command (clone, apply, commit and push alike). */
function hardening(policy: GitTransportPolicy): [string, string][] {
  const entries: [string, string][] = [
    ["http.followRedirects", "false"],
    ["protocol.ext.allow", "never"],
  ];
  if (!policy.isLocalRemoteAllowed) entries.push(["protocol.file.allow", "never"]);
  return entries;
}

/**
 * Child environment: no inherited variables, plus `GIT_CONFIG_*` entries that hold for every command
 * of the process: no HTTP redirects (a 30x must never carry the credential to another URL), no ext
 * transport and, in production, no local remotes. The credential is an `http.<origin>/.extraHeader`
 * entry, so git only sends it to that origin even if a submodule points elsewhere.
 */
export function gitEnvironment(home: string, auth: GitAuth | null, policy: GitTransportPolicy = PRODUCTION_TRANSPORT): Record<string, string> {
  const entries = hardening(policy);
  if (auth !== null) {
    const basic = Buffer.from(`x-access-token:${auth.token}`, "utf8").toString("base64");
    entries.push([`http.${new URL(auth.url).origin}/.extraHeader`, `Authorization: Basic ${basic}`]);
  }
  const env: Record<string, string> = {
    HOME: home,
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    LC_ALL: "C",
    GIT_CONFIG_COUNT: String(entries.length),
  };
  entries.forEach(([key, value], index) => {
    env[`GIT_CONFIG_KEY_${String(index)}`] = key;
    env[`GIT_CONFIG_VALUE_${String(index)}`] = value;
  });
  return env;
}
