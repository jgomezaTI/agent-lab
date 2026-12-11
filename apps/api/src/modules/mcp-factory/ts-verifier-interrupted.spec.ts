import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { TsVerifier } from "./ts-verifier.service.js";

type ExecCallback = (error: Error | null, stdout: string, stderr: string) => void;

const child = vi.hoisted(() => ({ failure: null as (Error & Record<string, unknown>) | null }));

vi.mock("node:child_process", () => ({
  execFile: (...args: unknown[]): void => {
    (args[3] as ExecCallback)(child.failure, "", "");
  },
}));

const MAIN = "tools/custom/moodle_usuarios_listar.ts";
/** Partial output: a diagnostic for a file the proposal did not generate, nothing for the generated one. */
const PARTIAL = "tools/secure-tool-wrapper.ts(1,1): error TS2304: Cannot find name 'x'.";

function failing(fields: Record<string, unknown>): Error & Record<string, unknown> {
  return Object.assign(new Error("tsc"), { stdout: PARTIAL }, fields);
}

describe("015/R2-8 a tsc that did not finish never counts as passed", () => {
  // covers: AC-01
  it.each([
    { name: "killed by the timeout", fields: { killed: true, signal: "SIGTERM", code: null } },
    { name: "terminated by a signal", fields: { killed: false, signal: "SIGKILL", code: null } },
    { name: "output buffer exceeded", fields: { killed: false, signal: null, code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" } },
  ])("AC-01 $name -> unavailable", async ({ fields }) => {
    child.failure = failing(fields);
    await expect(new TsVerifier().verify(mkdtempSync(join(tmpdir(), "agentlab-unit-killed-")), [MAIN])).resolves.toBe("unavailable");
  });

  it("AC-01 a tsc that exited by itself with diagnostics only for other files still passes the generated ones", async () => {
    child.failure = failing({ killed: false, signal: null, code: 2 });
    await expect(new TsVerifier().verify(mkdtempSync(join(tmpdir(), "agentlab-unit-exited-")), [MAIN])).resolves.toBe("passed");
  });
});
