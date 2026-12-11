import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { actorFrom, createBearerVerifier, createWindowLimiter, DEFAULT_ACTOR } from "../src/auth.js";
import { ConfigError, parseConfig } from "../src/config.js";
import { maskPii } from "../src/pii.js";
import { captureLogs, SGD_CORPUS, TEST_TOKEN } from "./support.js";

const SHORT_TOKEN = "corto-secreto";
const VALID_ENV = { CLIENT_ID: "sgdhabitat", CORPUS_DIR: SGD_CORPUS, MCP_BEARER_TOKEN: TEST_TOKEN };

function configErrorNames(env: Record<string, string | undefined>): readonly string[] {
  try {
    parseConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error.names;
    throw error;
  }
  return [];
}

describe("017 configuration (FR-007)", () => {
  it("parses the six variables with conservative defaults", () => {
    expect(parseConfig(VALID_ENV)).toEqual({ port: 8080, clientId: "sgdhabitat", corpusDir: SGD_CORPUS, bearerToken: TEST_TOKEN, logLevel: "info", timeoutMs: 10_000 });
    expect(parseConfig({ ...VALID_ENV, PORT: "9090", LOG_LEVEL: "warn", UPSTREAM_TIMEOUT_MS: "2500" })).toMatchObject({ port: 9090, logLevel: "warn", timeoutMs: 2500 });
  });

  it("caps UPSTREAM_TIMEOUT_MS at the 10 s contract limit", () => {
    expect(parseConfig({ ...VALID_ENV, UPSTREAM_TIMEOUT_MS: "60000" }).timeoutMs).toBe(10_000);
  });

  it("fails fast naming only the invalid variables, never their values", () => {
    const names = configErrorNames({ CLIENT_ID: "Bad Client", CORPUS_DIR: "relative/dir", MCP_BEARER_TOKEN: SHORT_TOKEN });
    expect(names).toEqual(["CLIENT_ID", "CORPUS_DIR", "MCP_BEARER_TOKEN"]);
    expect(() => parseConfig({})).toThrow(/CLIENT_ID, CORPUS_DIR, MCP_BEARER_TOKEN$/);
    expect(() => parseConfig({ ...VALID_ENV, MCP_BEARER_TOKEN: SHORT_TOKEN })).toThrow(ConfigError);
    expect(() => parseConfig({ ...VALID_ENV, MCP_BEARER_TOKEN: SHORT_TOKEN })).not.toThrow(new RegExp(SHORT_TOKEN));
  });
  it("refuses the .env.example placeholder even though it is long enough", () => {
    const example = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
    const placeholder = /^MCP_BEARER_TOKEN=(.*)$/m.exec(example)?.[1] ?? "";
    expect(placeholder.length).toBeGreaterThanOrEqual(32);
    expect(configErrorNames({ ...VALID_ENV, MCP_BEARER_TOKEN: placeholder })).toEqual(["MCP_BEARER_TOKEN"]);
  });
});

describe("017 bearer auth", () => {
  const verify = createBearerVerifier(TEST_TOKEN);

  it("017/AC-01 accepts only the exact bearer token", () => {
    // covers: AC-01
    expect(verify(`Bearer ${TEST_TOKEN}`)).toBe("ok");
    expect(verify(undefined)).toBe("missing_token");
    expect(verify("")).toBe("missing_token");
    expect(verify(`Bearer ${TEST_TOKEN}x`)).toBe("invalid_token");
    expect(verify(`Basic ${TEST_TOKEN}`)).toBe("invalid_token");
    expect(verify("Bearer ")).toBe("invalid_token");
  });

  it("defaults or accepts the actor header", () => {
    expect(actorFrom("agente-soporte")).toBe("agente-soporte");
    expect(actorFrom(undefined)).toBe(DEFAULT_ACTOR);
    expect(actorFrom(["a", "b"])).toBe(DEFAULT_ACTOR);
    expect(actorFrom("bad actor\n")).toBe(DEFAULT_ACTOR);
  });

  it("limits within a fixed window and resets on the next one", () => {
    let clock = 0;
    const allow = createWindowLimiter({ limit: 2, windowMs: 1000, now: () => clock });
    expect([allow(), allow(), allow()]).toEqual([true, true, false]);
    clock = 1000;
    expect(allow()).toBe(true);
  });
});

describe("017 PII masking and audit lines (FR-006)", () => {
  it.each([
    ["afiliado juan.perez@habitat.cl", "afiliado j***@habitat.cl"],
    ["RUT 12.345.678-5", "RUT **.***.***-*"],
    ["RUT 123456785", "RUT **.***.***-*"],
    ["fono +56 9 8765 4321", "fono +56 * **** ****"],
    ["Bearer abc.def-123", "Bearer [REDACTED]"],
    ["token=supersecreto", "token=[REDACTED]"],
    ["clave sk-abcdefghijklmnop", "clave [REDACTED]"],
  ])("017/AC-05 masks %s", (raw, expected) => {
    // covers: AC-05
    expect(maskPii(raw)).toBe(expected);
  });

  it("017/AC-05 masks every string field of an audit line and never prints the bearer token", () => {
    // covers: AC-05
    const logs = captureLogs();
    logs.logger.toolCall({ actor: "maria@habitat.cl", tool: "knowledge_manual_search", ticketId: "12.345.678-5", result: "success", errorCode: null, durationMs: 3, recordCount: 2 });
    logs.logger.authRejected("invalid_token");
    logs.logger.info("corpus_indexed", { documentCount: 6, note: `Bearer ${TEST_TOKEN}` });
    logs.logger.error("boot_failed", { detail: "fono 2 2345 6789" });
    const [call, rejected, info, failed] = logs.json();
    expect(call).toMatchObject({ level: "info", event: "mcp_tool_call", actor: "m***@habitat.cl", ticketId: "**.***.***-*" });
    expect(call?.["timestamp"]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(rejected).toMatchObject({ level: "warn", event: "mcp_auth_rejected", reason: "invalid_token" });
    expect(info).toMatchObject({ documentCount: 6, note: "Bearer [REDACTED]" });
    expect(failed).toMatchObject({ level: "error", detail: "fono +56 * **** ****" });
    expect(logs.lines.join("")).not.toContain(TEST_TOKEN);
  });
});
