import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { Injectable, Logger } from "@nestjs/common";
import type { VerificationStatus } from "./gates.token.js";

const run = promisify(execFile);
/** Packages a generated tool may import whose types the check needs (resolved from the API's own install). */
const TYPED_PACKAGES: readonly string[] = ["zod", "pino"];
const TSC_TIMEOUT_MS = 60_000;
/** 4 MiB of compiler output. */
const MAX_OUTPUT_BYTES = 4_194_304;
/** `path(line,col): error TS1234: ...` with `--pretty false`. */
const DIAGNOSTIC = /^(.+?)\(\d+,\d+\): error TS\d+:/;

function packageDir(name: string): string | null {
  try {
    const entry = createRequire(import.meta.url).resolve(name);
    const marker = `${join("node_modules", name)}/`;
    const index = entry.lastIndexOf(marker);
    return index === -1 ? null : entry.slice(0, index + marker.length - 1);
  } catch (error) {
    Logger.warn({ event: "mcp_factory.verifier_package_missing", name, error: error instanceof Error ? error.name : "unknown" }, "TsVerifier");
    return null;
  }
}

function tscEntry(): string | null {
  try {
    return createRequire(import.meta.url).resolve("typescript/lib/tsc.js");
  } catch {
    Logger.warn({ event: "mcp_factory.verifier_unavailable", error: "tsc_missing" }, "TsVerifier");
    return null;
  }
}

function projectConfig(roots: readonly string[], paths: Record<string, string[]>): string {
  const compilerOptions = {
    noEmit: true,
    strict: true,
    target: "ES2023",
    module: "ESNext",
    moduleResolution: "Bundler",
    lib: ["ES2023", "DOM"],
    types: [],
    skipLibCheck: true,
    noUnusedLocals: false,
    paths,
  };
  return JSON.stringify({ compilerOptions, files: roots });
}

/** Error diagnostics of the generated files only, or null when tsc did not report diagnostics at all. */
function generatedErrors(output: string, dir: string, roots: ReadonlySet<string>): number | null {
  const files = output.split("\n").flatMap((line) => {
    const match = DIAGNOSTIC.exec(line.trim());
    return match?.[1] === undefined ? [] : [resolve(dir, match[1])];
  });
  if (files.length === 0) return null;
  return files.filter((file) => roots.has(file)).length;
}

function stdoutOf(error: unknown): string {
  return typeof error === "object" && error !== null && "stdout" in error && typeof error.stdout === "string" ? error.stdout : "";
}

/**
 * `tsc --noEmit` of the generated files in a child process (the event loop stays free), inside the
 * ephemeral workspace. Nothing is executed: no client scripts, no installs, generated tests never run.
 * The project file lives outside the workspace so it is never staged. Only diagnostics of the generated
 * files count. Fails closed: a missing toolchain, a crash or a timeout is `unavailable`.
 */
@Injectable()
export class TsVerifier {
  async verify(dir: string, generated: readonly string[]): Promise<VerificationStatus> {
    const paths: Record<string, string[]> = {};
    for (const name of TYPED_PACKAGES) {
      const location = packageDir(name);
      if (location === null) return "unavailable";
      paths[name] = [location];
    }
    const tsc = tscEntry();
    if (tsc === null) return "unavailable";
    const roots = generated.map((path) => resolve(dir, path));
    const configDir = await mkdtemp(join(tmpdir(), "agentlab-tsc-"));
    try {
      const project = join(configDir, "tsconfig.json");
      await writeFile(project, projectConfig(roots, paths), "utf8");
      const options = { cwd: dir, env: { LC_ALL: "C" }, timeout: TSC_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES };
      // null: tsc exited 0; otherwise the diagnostics it printed before exiting non-zero.
      const failure = await run(process.execPath, [tsc, "-p", project, "--pretty", "false"], options).then(
        () => null,
        (error: unknown) => stdoutOf(error),
      );
      if (failure === null) return "passed";
      const errors = generatedErrors(failure, dir, new Set(roots));
      if (errors === null) return "unavailable";
      return errors === 0 ? "passed" : "failed";
    } finally {
      await rm(configDir, { recursive: true, force: true });
    }
  }
}
