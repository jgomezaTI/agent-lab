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

describe("016/AC-04 secret backend fails closed in production", () => {
  const PROD = "production";
  const AWS = { ...base, VAULT_MASTER_KEY: undefined, VAULT_BACKEND: "aws_ssm", AWS_REGION: "us-east-1" };
  const KMS = "arn:aws:kms:us-east-1:123456789012:key/0f1e2d3c-4b5a-4968-8776-655443322110";
  const RDS = "postgresql://agentlab@rds.internal:5432/agentlab?sslmode=verify-full";
  const DEPLOYED = { ...AWS, NODE_ENV: PROD, AGENTLAB_ENV: "prod", DATABASE_URL: RDS, AWS_KMS_KEY_ID: KMS };

  it("AC-04 refuses NODE_ENV=production with the local backend (explicit or default) and names the variable only", () => {
    // covers: AC-04
    expect(() => readAppEnv({ ...base, NODE_ENV: PROD, VAULT_BACKEND: "local_dev_encrypted" })).toThrow(/VAULT_BACKEND: NODE_ENV=production requires aws_ssm or aws_secrets_manager/);
    expect(() => readAppEnv({ ...base, NODE_ENV: PROD })).toThrow(/VAULT_BACKEND/);
    const boot = (): unknown => readAppEnv({ ...base, NODE_ENV: PROD });
    expect(boot).toThrow("VAULT_BACKEND");
    expect(boot).not.toThrow(base.VAULT_MASTER_KEY);
  });

  it("AC-04 boots production on AWS backends without a master key and requires a region", () => {
    // covers: AC-04
    const ssm = readAppEnv(DEPLOYED);
    expect([ssm.VAULT_BACKEND, ssm.VAULT_MASTER_KEY, ssm.AWS_REGION, ssm.AGENTLAB_ENV, ssm.AWS_KMS_KEY_ID]).toEqual(["aws_ssm", "", "us-east-1", "prod", KMS]);
    const sm = readAppEnv({ ...DEPLOYED, VAULT_BACKEND: "aws_secrets_manager", AGENTLAB_ENV: "staging" });
    expect([sm.VAULT_BACKEND, sm.AGENTLAB_ENV]).toEqual(["aws_secrets_manager", "staging"]);
    expect(() => readAppEnv({ ...AWS, AWS_REGION: "" })).toThrow(/AWS_REGION/);
    expect(() => readAppEnv({ ...AWS, AWS_REGION: "us east 1" })).toThrow(/AWS_REGION/);
    expect(readAppEnv({ ...AWS, VAULT_MASTER_KEY: "CD".repeat(32) }).VAULT_MASTER_KEY).toBe("cd".repeat(32));
  });

  it("AC-04 AGENTLAB_ENV staging or prod is deployed even without NODE_ENV=production, and NODE_ENV typos are refused", () => {
    // covers: AC-04
    for (const name of ["staging", "prod"]) expect(() => readAppEnv({ ...base, AGENTLAB_ENV: name })).toThrow(/VAULT_BACKEND/);
    for (const typo of ["Production", "prod", "staging"]) expect(() => readAppEnv({ ...DEPLOYED, NODE_ENV: typo })).toThrow(/Invalid NODE_ENV/);
    expect(readAppEnv({ ...base, NODE_ENV: " " }).NODE_ENV).toBe("development");
  });

  it("FR-009 production needs an explicit, non-local AGENTLAB_ENV (no silent dev prefix)", () => {
    expect(() => readAppEnv({ ...DEPLOYED, AGENTLAB_ENV: undefined })).toThrow(/Missing AGENTLAB_ENV/);
    expect(() => readAppEnv({ ...DEPLOYED, AGENTLAB_ENV: " " })).toThrow(/Missing AGENTLAB_ENV/);
    for (const name of ["dev", "local", "test", "e2e"]) expect(() => readAppEnv({ ...DEPLOYED, AGENTLAB_ENV: name })).toThrow(/local environment name/);
    expect(readAppEnv({ ...AWS, AGENTLAB_ENV: undefined }).AGENTLAB_ENV).toBe("dev");
  });

  it("FR-009 production and staging require DATABASE_URL with sslmode=verify-full and never echo the URL", () => {
    for (const url of ["postgresql://u:pw-canary@rds.internal/db", "postgresql://u:pw-canary@rds.internal/db?sslmode=require", "not a url pw-canary"]) {
      const boot = (): unknown => readAppEnv({ ...DEPLOYED, DATABASE_URL: url });
      expect(boot).toThrow(/sslmode=verify-full/);
      expect(boot).not.toThrow(/pw-canary/);
    }
    expect(() => readAppEnv({ ...DEPLOYED, NODE_ENV: "test", AGENTLAB_ENV: "staging", DATABASE_URL: base.DATABASE_URL })).toThrow(/sslmode=verify-full/);
    expect(readAppEnv({ ...DEPLOYED, DATABASE_URL: `${RDS}&sslrootcert=/etc/ssl/rds/global-bundle.pem` }).DATABASE_URL).toContain("verify-full");
    expect(readAppEnv(base).DATABASE_URL).toBe(base.DATABASE_URL);
  });

  it("M3 AWS backends refuse static AWS keys, session tokens and profiles (instance role only), naming the variable only", () => {
    for (const name of ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_PROFILE"]) {
      const boot = (): unknown => readAppEnv({ ...AWS, [name]: "static-canary-value" });
      expect(boot).toThrow(new RegExp(`remove ${name}\\. AWS secret backends use the EC2 instance role only`));
      expect(boot).not.toThrow(/static-canary-value/);
    }
    expect(readAppEnv({ ...AWS, AWS_PROFILE: " " }).VAULT_BACKEND).toBe("aws_ssm");
    expect(readAppEnv({ ...base, AWS_PROFILE: "dev" }).VAULT_BACKEND).toBe("local_dev_encrypted");
  });

  it("M4 AWS_KMS_KEY_ID is required for AWS backends in production, validated when set, ignored for the local vault", () => {
    expect(() => readAppEnv({ ...DEPLOYED, AWS_KMS_KEY_ID: "" })).toThrow(/Missing AWS_KMS_KEY_ID/);
    expect(() => readAppEnv({ ...AWS, AWS_KMS_KEY_ID: "not a key" })).toThrow(/Invalid AWS_KMS_KEY_ID/);
    for (const key of ["alias/agentlab", "0f1e2d3c-4b5a-4968-8776-655443322110", "arn:aws:kms:us-east-1:123456789012:alias/agentlab"]) expect(readAppEnv({ ...AWS, AWS_KMS_KEY_ID: key }).AWS_KMS_KEY_ID).toBe(key);
    expect(readAppEnv(AWS).AWS_KMS_KEY_ID).toBe("");
    expect(readAppEnv({ ...base, AWS_KMS_KEY_ID: "alias/agentlab" }).AWS_KMS_KEY_ID).toBe("");
  });

  it("validates the backend name, the environment slug and the web base URL", () => {
    expect(() => readAppEnv({ ...base, VAULT_BACKEND: "vault" })).toThrow(/Invalid VAULT_BACKEND/);
    expect(() => readAppEnv({ ...base, AGENTLAB_ENV: "../prod" })).toThrow(/AGENTLAB_ENV/);
    expect(() => readAppEnv({ ...base, AGENTLAB_ENV: "p".repeat(33) })).toThrow(/AGENTLAB_ENV/);
    expect(() => readAppEnv({ ...base, AGENTLAB_WEB_BASE_URL: "http://agentlab.mas.test" })).toThrow(/AGENTLAB_WEB_BASE_URL/);
    const local = readAppEnv({ ...base, AGENTLAB_WEB_BASE_URL: "https://agentlab.mas.test/" });
    expect([local.VAULT_BACKEND, local.AWS_REGION, local.AGENTLAB_WEB_BASE_URL]).toEqual(["local_dev_encrypted", "", "https://agentlab.mas.test"]);
  });

  it("017 KNOWLEDGE_MCP_ALLOWED_HOSTS denies by default and refuses malformed or portless entries", () => {
    expect(readAppEnv(base).KNOWLEDGE_MCP_ALLOWED_HOSTS).toBe("");
    expect(
      readAppEnv({ ...base, KNOWLEDGE_MCP_ALLOWED_HOSTS: " Knowledge-MCP-sgd:8080, knowledge-mcp-sgd:8080, https://10.0.0.5:8443 " })
        .KNOWLEDGE_MCP_ALLOWED_HOSTS,
    ).toBe("knowledge-mcp-sgd:8080,https://10.0.0.5:8443");
    for (const bad of ["knowledge-mcp-sgd", "10.0.0.5", "host/path", "user@host:8080", "-host:8080", "host:port"]) {
      expect(() => readAppEnv({ ...base, KNOWLEDGE_MCP_ALLOWED_HOSTS: bad })).toThrow(/Invalid KNOWLEDGE_MCP_ALLOWED_HOSTS/);
    }
  });

  it("MCP_RESOURCE_BASE_URL defaults to http://127.0.0.1 and requires https when deployed", () => {
    const publicOrigin = "https://agentlab.example.cl";
    expect(readAppEnv(base).MCP_RESOURCE_BASE_URL).toBe("http://127.0.0.1");
    expect(readAppEnv({ ...base, MCP_RESOURCE_BASE_URL: publicOrigin }).MCP_RESOURCE_BASE_URL).toBe(publicOrigin);
    expect(() => readAppEnv({ ...base, MCP_RESOURCE_BASE_URL: "https://agentlab.example.cl/path" })).toThrow(/Invalid MCP_RESOURCE_BASE_URL/);
    expect(() => readAppEnv({ ...DEPLOYED, MCP_RESOURCE_BASE_URL: "http://agentlab.example.cl" })).toThrow(/Invalid MCP_RESOURCE_BASE_URL/);
  });
});
