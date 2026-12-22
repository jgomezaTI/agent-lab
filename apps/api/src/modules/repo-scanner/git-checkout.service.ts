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
  CLONE_TIMEOUT_MS,
  cloneArgs,
  gitEnvironment,
  type Checkout,
  type CheckoutRequest,
  type GitCheckoutPort,
} from "./repo-scanner.token.js";

const run = promisify(execFile);

/** Shallow clone with the system git through execFile (no shell). Pins the validated public IP via http.curloptResolve. */
@Injectable()
export class SystemGitCheckout implements GitCheckoutPort {
  constructor(
    private readonly config: ConfigService,
    @Optional() @Inject(GIT_DNS_LOOKUP) private readonly resolveHost: DnsLookup = defaultDnsLookup,
  ) {}

  async checkout(request: CheckoutRequest): Promise<Checkout> {
    if (!request.url.startsWith("https://")) throw new Error("clone_failed");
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
    } catch {
      await dispose();
      throw new Error("clone_failed");
    }
  }
}
