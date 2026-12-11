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

/**
 * Child environment: no inherited variables. The credential is an `http.<origin>/.extraHeader`
 * entry, so git only sends it to that origin even if a redirect or submodule points elsewhere.
 */
export function gitEnvironment(home: string, auth: GitAuth | null): Record<string, string> {
  const env: Record<string, string> = {
    HOME: home,
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    LC_ALL: "C",
  };
  if (auth === null) return env;
  const basic = Buffer.from(`x-access-token:${auth.token}`, "utf8").toString("base64");
  return {
    ...env,
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `http.${new URL(auth.url).origin}/.extraHeader`,
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`,
  };
}
