import { describe, expect, it } from "vitest";
import { deriveSessionKey, readAppEnv } from "./env.js";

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
