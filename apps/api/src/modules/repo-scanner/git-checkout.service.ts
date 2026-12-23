import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Inject, Injectable, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { configString } from "../../config/read.js";
import { assertPublicGitHost, defaultDnsLookup, GIT_DNS_LOOKUP, type DnsLookup } from "./git-host-dns.token.js";
import {
  classifyGitCloneFailure,
  CLONE_TIMEOUT_MS,
  cloneArgs,
  GitCheckoutError,
  gitEnvironment,
  type Checkout,
  type CheckoutRequest,
  type GitCheckoutPort,
  type GitCloneFailureInput,
} from "./repo-scanner.token.js";

const run = promisify(execFile);

function extractCloneFailure(error: unknown, hasToken: boolean): GitCloneFailureInput {
  const record = typeof error === "object" && error !== null ? (error as Record<string, unknown>) : {};
  const rawStderr = record["stderr"];
  let stderr = "";
  if (typeof rawStderr === "string") stderr = rawStderr;
  else if (Buffer.isBuffer(rawStderr)) stderr = rawStderr.toString("utf8");
  const isKilled = record["killed"] === true;
  const signal = typeof record["signal"] === "string" ? record["signal"] : null;
  const rawCode = record["code"];
  const code = typeof rawCode === "number" || typeof rawCode === "string" ? rawCode : null;
  return { stderr, isKilled, signal, code, hasToken };
}

/** Shallow clone with the system git through execFile (no shell). Pins the validated public IP via http.curloptResolve. */
@Injectable()
export class SystemGitCheckout implements GitCheckoutPort {
  constructor(
    private readonly config: ConfigService,
    @Optional() @Inject(GIT_DNS_LOOKUP) private readonly resolveHost: DnsLookup = defaultDnsLookup,
  ) {}

  async checkout(request: CheckoutRequest): Promise<Checkout> {
    if (!request.url.startsWith("https://")) throw new GitCheckoutError("git_host_not_allowed");
    const pinned = await assertPublicGitHost(request.url, this.resolveHost);
    const root = await mkdtemp(join(tmpdir(), "agentlab-scan-"));
    const dispose = (): Promise<void> => rm(root, { recursive: true, force: true });
    try {
      const git = configString(this.config, "GIT_BINARY");
      const env = gitEnvironment(root, request.token === null ? null : { url: request.url, token: request.token });
      const dir = join(root, "checkout");
      const args = ["-c", `http.curloptResolve=${pinned.curloptResolve}`, ...cloneArgs(request.url, request.ref, dir)];
      await run(git, args, { env, timeout: CLONE_TIMEOUT_MS });
      const { stdout } = await run(git, ["-C", dir, "rev-parse", "HEAD"], { env, timeout: CLONE_TIMEOUT_MS });
      return { dir, commitSha: stdout.trim(), dispose };
    } catch (error) {
      await dispose();
      if (error instanceof GitCheckoutError) throw error;
      const classified = classifyGitCloneFailure(extractCloneFailure(error, request.token !== null));
      throw new GitCheckoutError(classified);
    }
  }
}
