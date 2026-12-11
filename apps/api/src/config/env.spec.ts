import { describe, expect, it } from "vitest";
import type { ConfigService } from "@nestjs/config";
import { headerLines, readCookie } from "../http.js";
import { deriveSessionKey, mcpEnabled, readAppEnv } from "./env.js";
import { configNumber, configString } from "./read.js";

const base = {
  DATABASE_URL: "postgresql://u@localhost/db",
  VAULT_MASTER_KEY: "AB".repeat(32),
  SESSION_SECRET: "s".repeat(40),
};

describe("AC-01 environment derives secrets without new credentials", () => {
  it("AC-01 derives distinct JWT keys from SESSION_SECRET with HKDF", () => {
    const env = readAppEnv(base);
    expect(env.JWT_ACCESS_SECRET).toBe(deriveSessionKey(base.SESSION_SECRET, "jwt-access"));
    expect(env.JWT_ACCESS_SECRET).not.toBe(env.JWT_REFRESH_SECRET);
    expect(env.JWT_ACCESS_SECRET).toMatch(/^[0-9a-f]{64}$/);
    expect(env.VAULT_MASTER_KEY).toBe("ab".repeat(32));
    expect(env.GIT_BINARY).toBe("/usr/bin/git");
  });

  it("AC-01 prefers explicit secrets and a configured git binary", () => {
    const env = readAppEnv({ ...base, JWT_ACCESS_SECRET: "a", JWT_REFRESH_SECRET: "r", GIT_BINARY: "/opt/git" });
    expect([env.JWT_ACCESS_SECRET, env.JWT_REFRESH_SECRET, env.GIT_BINARY]).toEqual(["a", "r", "/opt/git"]);
  });

  it("AC-01 fails fast on short session secrets and malformed vault keys", () => {
    expect(() => readAppEnv({ ...base, SESSION_SECRET: "short" })).toThrow(/JWT_ACCESS_SECRET or SESSION_SECRET/);
    expect(() => readAppEnv({ ...base, VAULT_MASTER_KEY: "nope" })).toThrow(/VAULT_MASTER_KEY/);
    expect(() => readAppEnv({ ...base, VAULT_MASTER_KEY: undefined })).toThrow(/VAULT_MASTER_KEY/);
  });
});

describe("environment defaults and validation", () => {
  it("applies defaults and keeps explicit optional values", () => {
    const defaults = readAppEnv(base);
    expect([defaults.CORS_ORIGIN, defaults.TRUST_PROXY, defaults.LOG_LEVEL, defaults.NODE_ENV, defaults.LOG_FILE, defaults.PORT]).toEqual(["", "", "info", "development", "", 0]);
    const explicit = readAppEnv({ ...base, CORS_ORIGIN: "http://a", TRUST_PROXY: "1", LOG_LEVEL: "debug", NODE_ENV: "test", LOG_FILE: " /tmp/x.log ", PORT: "3000", LOG_FILE_RETENTION_DAYS: " " });
    expect([explicit.CORS_ORIGIN, explicit.TRUST_PROXY, explicit.LOG_LEVEL, explicit.NODE_ENV, explicit.LOG_FILE, explicit.PORT]).toEqual(["http://a", "1", "debug", "test", "/tmp/x.log", 3000]);
  });

  it("rejects missing DATABASE_URL and invalid numbers", () => {
    expect(() => readAppEnv({ ...base, DATABASE_URL: "" })).toThrow(/DATABASE_URL/);
    expect(() => readAppEnv({ ...base, PORT: "-1" })).toThrow(/Invalid PORT/);
    expect(() => readAppEnv({ ...base, LOGIN_THROTTLE_LIMIT: "x" })).toThrow(/Invalid LOGIN_THROTTLE_LIMIT/);
  });

  it("LLM and GitHub endpoints: https only, empty LLM URL disables generation", () => {
    const defaults = readAppEnv(base);
    expect([defaults.AGENTLAB_LLM_BASE_URL, defaults.AGENTLAB_LLM_MODEL, defaults.GITHUB_API_BASE_URL]).toEqual(["", "", "https://api.github.com"]);
    const explicit = readAppEnv({ ...base, AGENTLAB_LLM_BASE_URL: "https://llm.mas.test/v1/", AGENTLAB_LLM_MODEL: " m1 " });
    expect([explicit.AGENTLAB_LLM_BASE_URL, explicit.AGENTLAB_LLM_MODEL]).toEqual(["https://llm.mas.test/v1", "m1"]);
    expect(() => readAppEnv({ ...base, AGENTLAB_LLM_BASE_URL: "http://llm.mas.test" })).toThrow(/AGENTLAB_LLM_BASE_URL/);
    expect(() => readAppEnv({ ...base, GITHUB_API_BASE_URL: "https://u:p@api.github.com" })).toThrow(/GITHUB_API_BASE_URL/);
  });

  it("MCP stays off unless explicitly enabled", () => {
    expect([mcpEnabled({}), mcpEnabled({ MCP_ENABLED: "true" }), mcpEnabled({ MCP_ENABLED: "1" }), mcpEnabled({ MCP_ENABLED: "yes" })]).toEqual([false, true, true, false]);
  });

  it("config readers fail fast on missing or mistyped values", () => {
    const values: Record<string, unknown> = { CORS_ORIGIN: "x", PORT: 8080, LOG_LEVEL: Number.NaN };
    const config = { get: (name: string): unknown => values[name] } as unknown as ConfigService;
    expect(configString(config, "CORS_ORIGIN")).toBe("x");
    expect(configNumber(config, "PORT")).toBe(8080);
    expect(() => configString(config, "PORT")).toThrow(/Missing PORT/);
    expect(() => configNumber(config, "LOG_LEVEL")).toThrow(/Missing LOG_LEVEL/);
  });

  it("cookie and header helpers ignore malformed input", () => {
    expect(readCookie({ cookies: { a: "1" } }, "a")).toBe("1");
    expect(readCookie({ cookies: { a: 1 } }, "a")).toBeUndefined();
    expect(readCookie({}, "a")).toBeUndefined();
    expect(headerLines("x")).toEqual(["x"]);
    expect(headerLines(["x", "y"])).toEqual(["x", "y"]);
    expect(headerLines([1])).toEqual([]);
    expect(headerLines(undefined)).toEqual([]);
  });
});
