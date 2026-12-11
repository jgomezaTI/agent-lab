/**
 * Review M4 contract test: the real HttpKnowledgeProbe against the real knowledge-mcp server (spec 017).
 * The server runs as a child process from its built `dist/main.js`; nothing from packages/knowledge-mcp is
 * imported (dependency-cruiser `nobody-imports-knowledge-mcp`): the two sides meet only over HTTP.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { KNOWLEDGE_COMPLIANCE_CHECKS } from "@agentlab/contracts/knowledge-mcp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HttpKnowledgeProbe } from "../src/modules/knowledge-mcp/knowledge-probe.service.js";

const PACKAGE_DIR = fileURLToPath(new URL("../../../packages/knowledge-mcp/", import.meta.url));
const TSC = fileURLToPath(new URL("../../../packages/knowledge-mcp/node_modules/typescript/bin/tsc", import.meta.url));
const CORPUS_DIR = fileURLToPath(new URL("../../../packages/knowledge-mcp/test/fixtures/corpus/sgdhabitat", import.meta.url));
const BOOT_ATTEMPTS = 100;
const BOOT_POLL_MS = 100;
const TOKEN_BYTES = 32;
const EXPECTED_DOCUMENTS = 6;
const state: { child: ChildProcess | null; baseUrl: string; token: string } = { child: null, baseUrl: "", token: "" };

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const address = probe.address();
  await new Promise<void>((resolve) => {
    probe.close(() => {
      resolve();
    });
  });
  if (address === null || typeof address === "string") throw new Error("no port");
  return address.port;
}

async function waitHealthy(baseUrl: string): Promise<void> {
  for (let attempt = 0; attempt < BOOT_ATTEMPTS; attempt += 1) {
    const response = await fetch(`${baseUrl}/healthz`).catch(() => null);
    if (response?.status === 200) {
      await response.body?.cancel();
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, BOOT_POLL_MS));
  }
  throw new Error("knowledge-mcp did not become healthy");
}

beforeAll(async () => {
  execFileSync(process.execPath, [TSC, "-p", "tsconfig.build.json"], { cwd: PACKAGE_DIR, stdio: "ignore" });
  const port = await freePort();
  state.token = randomBytes(TOKEN_BYTES).toString("hex");
  state.baseUrl = `http://127.0.0.1:${String(port)}`;
  const env = { PATH: process.env["PATH"] ?? "", PORT: String(port), CLIENT_ID: "sgdhabitat", CORPUS_DIR, MCP_BEARER_TOKEN: state.token, LOG_LEVEL: "error" };
  state.child = spawn(process.execPath, ["dist/main.js"], { cwd: PACKAGE_DIR, env, stdio: "ignore" });
  await waitHealthy(state.baseUrl);
});

afterAll(() => {
  state.child?.kill("SIGTERM");
});

describe("017 review M4: HttpKnowledgeProbe against the real knowledge-mcp server", () => {
  it("017/AC-06 passes all seven Slide 10 checks and reads the real corpus summary", async () => {
    // covers: AC-06
    const outcome = await new HttpKnowledgeProbe().probe({ baseUrl: state.baseUrl, clientId: "sgdhabitat", token: state.token });
    expect(outcome.errorCode).toBeNull();
    expect(outcome.checks).toEqual(KNOWLEDGE_COMPLIANCE_CHECKS.map((check) => ({ check, isPassing: true })));
    expect(outcome.toolNames).toEqual(expect.arrayContaining(["knowledge_manual_search", "knowledge_section_get", "knowledge_source_list"]));
    expect(outcome.corpus?.documentCount).toBe(EXPECTED_DOCUMENTS);
    expect(outcome.corpus?.quarantinedCount).toBeGreaterThan(0);
  });

  it("017/AC-06 fails client_id_match only, when the registry expects another client", async () => {
    // covers: AC-06
    const outcome = await new HttpKnowledgeProbe().probe({ baseUrl: state.baseUrl, clientId: "enaex_brasil", token: state.token });
    expect(outcome.checks.filter((result) => !result.isPassing).map((result) => result.check)).toEqual(["client_id_match"]);
  });
});
