import { hkdfSync } from "node:crypto";
import { z } from "zod";

/** Días de archivos rotados que se conservan si LOG_FILE_RETENTION_DAYS viene vacío. */
export const DEFAULT_LOG_FILE_RETENTION_DAYS = 14;

const DEFAULT_LOGIN_THROTTLE_LIMIT = 1000;
const MIN_SECRET_LENGTH = 32;
const DERIVED_KEY_BYTES = 32;
const VAULT_KEY_PATTERN = /^[0-9a-f]{64}$/i;

export type AppEnv = {
  DATABASE_URL: string;
  JWT_ACCESS_SECRET: string;
  JWT_REFRESH_SECRET: string;
  VAULT_MASTER_KEY: string;
  GIT_BINARY: string;
  LOGIN_THROTTLE_LIMIT: number;
  PORT: number;
  CORS_ORIGIN: string;
  TRUST_PROXY: string;
  LOG_LEVEL: string;
  NODE_ENV: string;
  LOG_FILE: string;
  LOG_FILE_RETENTION_DAYS: number;
  AGENTLAB_LLM_BASE_URL: string;
  AGENTLAB_LLM_MODEL: string;
  GITHUB_API_BASE_URL: string;
};

const DEFAULT_GITHUB_API_BASE_URL = "https://api.github.com";

/** MCP HTTP stays off unless the process opts in. Projects without tools leave it unset. */
export function mcpEnabled(source: NodeJS.ProcessEnv = process.env): boolean {
  const value = source["MCP_ENABLED"];
  return value === "true" || value === "1";
}

function requiredText(value: string | undefined, name: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(
      `Missing ${name}. Add the variable to the config module and .env.example.`,
    );
  }
  return value;
}

function optionalNumber(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = z.number().int().nonnegative().safeParse(Number(value));
  if (!parsed.success) {
    throw new Error(
      `Invalid ${name}. Add the variable to the config module and .env.example.`,
    );
  }
  return parsed.data;
}

function present(value: string | undefined): value is string {
  return typeof value === "string" && value.length > 0;
}

/** Derives a signing key from SESSION_SECRET with HKDF-SHA256 and a per-purpose label. */
export function deriveSessionKey(sessionSecret: string, purpose: "jwt-access" | "jwt-refresh"): string {
  const key = hkdfSync("sha256", sessionSecret, "agentlab", `agentlab/${purpose}/v1`, DERIVED_KEY_BYTES);
  return Buffer.from(key).toString("hex");
}

interface SigningSecretInput {
  readonly explicit: string | undefined;
  readonly sessionSecret: string | undefined;
  readonly purpose: "jwt-access" | "jwt-refresh";
  readonly name: string;
}

function signingSecret({ explicit, sessionSecret, purpose, name }: SigningSecretInput): string {
  if (present(explicit)) return explicit;
  if (present(sessionSecret) && sessionSecret.length >= MIN_SECRET_LENGTH) {
    return deriveSessionKey(sessionSecret, purpose);
  }
  return requiredText(undefined, `${name} or SESSION_SECRET (>= ${String(MIN_SECRET_LENGTH)} chars)`);
}

function vaultKey(value: string | undefined): string {
  if (!present(value) || !VAULT_KEY_PATTERN.test(value)) {
    throw new Error("Invalid VAULT_MASTER_KEY. Use 64 hex chars in .env.local and .env.example.");
  }
  return value.toLowerCase();
}

/** Empty stays empty (feature off); otherwise an https URL without credentials. */
function httpsUrl(value: string | undefined, name: string, fallback = ""): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "") return fallback;
  const parsed = z.url({ protocol: /^https$/ }).safeParse(text);
  if (!parsed.success || text.includes("@")) {
    throw new Error(`Invalid ${name}. Use an https URL in .env.local and .env.example.`);
  }
  return text.replace(/\/+$/, "");
}

function textOr(value: string | undefined, fallback: string): string {
  return present(value) ? value : fallback;
}

function trimmed(value: string | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

/** The only product helper that reads the environment. Callers use ConfigService. */
export function readAppEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const databaseUrl = source["DATABASE_URL"];
  const accessSecret = source["JWT_ACCESS_SECRET"];
  const refreshSecret = source["JWT_REFRESH_SECRET"];
  const sessionSecret = source["SESSION_SECRET"];
  const vaultMasterKey = source["VAULT_MASTER_KEY"];
  const gitBinary = source["GIT_BINARY"];
  const throttle = source["LOGIN_THROTTLE_LIMIT"];
  const port = source["PORT"];
  const corsOrigin = source["CORS_ORIGIN"];
  const trustProxy = source["TRUST_PROXY"];
  const logLevel = source["LOG_LEVEL"];
  const nodeEnv = source["NODE_ENV"];
  const logFile = source["LOG_FILE"];
  const logRetention = source["LOG_FILE_RETENTION_DAYS"];
  const llmBaseUrl = source["AGENTLAB_LLM_BASE_URL"];
  const llmModel = source["AGENTLAB_LLM_MODEL"];
  const githubApi = source["GITHUB_API_BASE_URL"];
  return {
    DATABASE_URL: requiredText(databaseUrl, "DATABASE_URL"),
    JWT_ACCESS_SECRET: signingSecret({ explicit: accessSecret, sessionSecret, purpose: "jwt-access", name: "JWT_ACCESS_SECRET" }),
    JWT_REFRESH_SECRET: signingSecret({ explicit: refreshSecret, sessionSecret, purpose: "jwt-refresh", name: "JWT_REFRESH_SECRET" }),
    GIT_BINARY: textOr(gitBinary, "/usr/bin/git"),
    VAULT_MASTER_KEY: vaultKey(vaultMasterKey),
    LOGIN_THROTTLE_LIMIT: optionalNumber(throttle, DEFAULT_LOGIN_THROTTLE_LIMIT, "LOGIN_THROTTLE_LIMIT"),
    PORT: optionalNumber(port, 0, "PORT"),
    CORS_ORIGIN: textOr(corsOrigin, ""),
    TRUST_PROXY: textOr(trustProxy, ""),
    LOG_LEVEL: textOr(logLevel, "info"),
    NODE_ENV: textOr(nodeEnv, "development"),
    LOG_FILE: trimmed(logFile),
    LOG_FILE_RETENTION_DAYS: optionalNumber(logRetention, DEFAULT_LOG_FILE_RETENTION_DAYS, "LOG_FILE_RETENTION_DAYS"),
    AGENTLAB_LLM_BASE_URL: httpsUrl(llmBaseUrl, "AGENTLAB_LLM_BASE_URL"),
    AGENTLAB_LLM_MODEL: trimmed(llmModel),
    GITHUB_API_BASE_URL: httpsUrl(githubApi, "GITHUB_API_BASE_URL", DEFAULT_GITHUB_API_BASE_URL),
  };
}
