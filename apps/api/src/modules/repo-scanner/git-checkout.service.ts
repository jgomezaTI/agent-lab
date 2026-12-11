import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { configString } from "../../config/read.js";
import {
  CLONE_TIMEOUT_MS,
  cloneArgs,
  gitEnvironment,
  type Checkout,
  type CheckoutRequest,
  type GitCheckoutPort,
} from "./repo-scanner.token.js";

const run = promisify(execFile);

/** Shallow clone with the system git through execFile (no shell). Production accepts https URLs only. */
@Injectable()
export class SystemGitCheckout implements GitCheckoutPort {
  constructor(private readonly config: ConfigService) {}

  async checkout(request: CheckoutRequest): Promise<Checkout> {
    if (!request.url.startsWith("https://")) throw new Error("clone_failed");
    const root = await mkdtemp(join(tmpdir(), "agentlab-scan-"));
    const dispose = (): Promise<void> => rm(root, { recursive: true, force: true });
    try {
      const git = configString(this.config, "GIT_BINARY");
      const env = gitEnvironment(root, request.token === null ? null : { url: request.url, token: request.token });
      const dir = join(root, "checkout");
      await run(git, cloneArgs(request.url, request.ref, dir), { env, timeout: CLONE_TIMEOUT_MS });
      const { stdout } = await run(git, ["-C", dir, "rev-parse", "HEAD"], { env, timeout: CLONE_TIMEOUT_MS });
      return { dir, commitSha: stdout.trim(), dispose };
    } catch {
      await dispose();
      throw new Error("clone_failed");
    }
  }
}
