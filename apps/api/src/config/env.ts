import { hkdfSync } from "node:crypto";
import { VAULT_BACKENDS, type VaultBackend } from "@agentlab/contracts/integrations";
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
  VAULT_BACKEND: VaultBackend;
  AGENTLAB_ENV: string;
  AWS_REGION: string;
  AWS_KMS_KEY_ID: string;
  AGENTLAB_WEB_BASE_URL: string;
  /** Spec 017: comma-separated `host:port` or `http(s)://host:port` origins the knowledge-MCP probe may call. Empty = none (deny by default). */
  KNOWLEDGE_MCP_ALLOWED_HOSTS: string;
  /** Base URL advertised as RFC 9728 MCP protected resource and authorization server (default http://127.0.0.1). */
  MCP_RESOURCE_BASE_URL: string;
};

const DEFAULT_GITHUB_API_BASE_URL = "https://api.github.com";
const DEFAULT_AGENTLAB_ENV = "dev";
const ENVIRONMENT_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_ENVIRONMENT_LENGTH = 32;
const AWS_REGION_PATTERN = /^[a-z]{2}(?:-[a-z]+)+-\d$/;
const LOCAL_BACKEND: VaultBackend = "local_dev_encrypted";
const NODE_ENVIRONMENTS = ["development", "test", "production"] as const;
/** AGENTLAB_ENV names of deployed environments: same fail-closed rules as NODE_ENV=production. */
const DEPLOYED_ENVIRONMENTS: readonly string[] = ["staging", "prod", "production"];
/** Names a deployed process must never run under (they would mix secrets with local development). */
const LOCAL_ENVIRONMENTS: readonly string[] = ["dev", "local", "development", "test", "e2e"];
/** The SDK default chain reads these before the instance role; AWS backends refuse them (instance role only). */
const STATIC_AWS_CREDENTIALS = ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_PROFILE"] as const;
/** Key id, key ARN, alias name or alias ARN of the AgentLab customer managed key. */
const KMS_KEY_PATTERN = /^(?:arn:aws[a-z-]*:kms:[a-z0-9-]+:\d{12}:(?:key|alias)\/[A-Za-z0-9/_-]+|alias\/[A-Za-z0-9/_-]+|(?:mrk-)?[0-9a-f-]{32,36})$/;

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

const ALLOWED_HOST_ENTRY = /^(?:https?:\/\/)?[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?:\d{1,5}$/;
const DEFAULT_MCP_RESOURCE_BASE_URL = "http://127.0.0.1";

/** Lowercased, trimmed, de-duplicated host:port or origin allowlist; bare hostnames without port are rejected. */
function hostAllowlist(value: string | undefined, name: string): string {
  const entries = trimmed(value).toLowerCase().split(",").map((entry) => entry.trim()).filter((entry) => entry !== "");
  if (entries.some((entry) => !ALLOWED_HOST_ENTRY.test(entry))) throw new Error(`Invalid ${name}. Use comma-separated host:port or http(s)://host:port entries in .env.local and .env.example.`);
  return [...new Set(entries)].join(",");
}

/** Validated MCP base URL: https in deployed environments, or http://127.0.0.1[:port] locally. */
function mcpResourceBaseUrl(value: string | undefined, isDeployed: boolean): string {
  const text = trimmed(value);
  if (text === "") return DEFAULT_MCP_RESOURCE_BASE_URL;
  const parsed = z.url({ protocol: isDeployed ? /^https$/ : /^https?$/ }).safeParse(text);
  if (!parsed.success || text.includes("@")) {
    throw new Error("Invalid MCP_RESOURCE_BASE_URL. Use an https URL (or http://127.0.0.1 locally) in .env.local and .env.example.");
  }
  const url = new URL(text);
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "") {
    throw new Error("Invalid MCP_RESOURCE_BASE_URL. Use an origin without path, query or fragment.");
  }
  return url.origin;
}

function textOr(value: string | undefined, fallback: string): string {
  return present(value) ? value : fallback;
}

function trimmed(value: string | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Only the three Node conventions: a typo such as `Production` or `prod` must not skip the production rules. */
function nodeEnvironment(value: string | undefined): string {
  const text = trimmed(value);
  const parsed = z.enum(NODE_ENVIRONMENTS).safeParse(text === "" ? "development" : text);
  if (!parsed.success) throw new Error(`Invalid NODE_ENV. Use one of ${NODE_ENVIRONMENTS.join(", ")} in .env.local and .env.example.`);
  return parsed.data;
}

/** Deployed = NODE_ENV=production or AGENTLAB_ENV staging/prod: either one turns every fail-closed rule on. */
function runsDeployed(nodeEnv: string, environment: string | undefined): boolean {
  return nodeEnv === "production" || DEPLOYED_ENVIRONMENTS.includes(trimmed(environment));
}

/** Deployed processes never run on the local AES vault: secrets live in AWS SSM or Secrets Manager (fail closed). */
function vaultBackend(value: string | undefined, isDeployed: boolean): VaultBackend {
  const text = trimmed(value);
  const parsed = z.enum(VAULT_BACKENDS).safeParse(text === "" ? LOCAL_BACKEND : text);
  if (!parsed.success) {
    throw new Error(`Invalid VAULT_BACKEND. Use one of ${VAULT_BACKENDS.join(", ")} in .env.local and .env.example.`);
  }
  if (isDeployed && parsed.data === LOCAL_BACKEND) {
    throw new Error("Invalid VAULT_BACKEND: NODE_ENV=production requires aws_ssm or aws_secrets_manager, and so do AGENTLAB_ENV staging and prod (local_dev_encrypted is development only).");
  }
  return parsed.data;
}

/** The AWS secret prefix segment. Deployed: explicit and never a local name, so environments never share paths. */
function environmentName(value: string | undefined, isDeployed: boolean): string {
  const text = trimmed(value);
  if (text === "" && isDeployed) throw new Error("Missing AGENTLAB_ENV. NODE_ENV=production needs an explicit environment (staging, prod) in the deploy environment.");
  if (text === "") return DEFAULT_AGENTLAB_ENV;
  if (text.length > MAX_ENVIRONMENT_LENGTH || !ENVIRONMENT_PATTERN.test(text)) {
    throw new Error("Invalid AGENTLAB_ENV. Use a lowercase slug (dev, staging, prod) in .env.local and .env.example.");
  }
  if (isDeployed && LOCAL_ENVIRONMENTS.includes(text)) throw new Error("Invalid AGENTLAB_ENV. NODE_ENV=production cannot use a local environment name (dev, local, test, e2e).");
  return text;
}

/** FR-009: deployed processes reach RDS over TLS with certificate and host name verification. Never echoes the URL. */
function databaseUrl(value: string | undefined, isDeployed: boolean): string {
  const text = requiredText(value, "DATABASE_URL");
  if (!isDeployed) return text;
  const sslMode = URL.canParse(text) ? new URL(text).searchParams.get("sslmode") : null;
  if (sslMode !== "verify-full") throw new Error("Invalid DATABASE_URL. Production and staging require sslmode=verify-full (RDS TLS with host verification).");
  return text;
}

/** AWS backends authenticate with the EC2 instance role only: static keys or a profile in the env are refused. */
function assertInstanceRoleOnly(source: NodeJS.ProcessEnv, backend: VaultBackend): void {
  if (backend === LOCAL_BACKEND) return;
  const found = STATIC_AWS_CREDENTIALS.filter((name) => present(trimmed(source[name])));
  if (found.length > 0) throw new Error(`Invalid AWS credentials: remove ${found.join(", ")}. AWS secret backends use the EC2 instance role only.`);
}

/** Customer managed key for SecureString / secret encryption. Required for AWS backends once deployed. */
function kmsKeyId(value: string | undefined, backend: VaultBackend, isDeployed: boolean): string {
  const text = trimmed(value);
  if (backend === LOCAL_BACKEND) return "";
  if (text === "" && isDeployed) throw new Error("Missing AWS_KMS_KEY_ID. AWS secret backends in production encrypt with the AgentLab customer managed key.");
  if (text !== "" && !KMS_KEY_PATTERN.test(text)) throw new Error("Invalid AWS_KMS_KEY_ID. Use a KMS key id, key ARN or alias in the deploy environment.");
  return text;
}

function awsRegion(value: string | undefined, backend: VaultBackend): string {
  const text = trimmed(value);
  if (backend === LOCAL_BACKEND && text === "") return "";
  if (!AWS_REGION_PATTERN.test(text)) {
    throw new Error("Invalid AWS_REGION. AWS secret backends need a region such as us-east-1 in .env.local and .env.example.");
  }
  return text;
}

type SecretBackendEnv = Pick<AppEnv, "VAULT_BACKEND" | "VAULT_MASTER_KEY" | "AGENTLAB_ENV" | "AWS_REGION" | "AWS_KMS_KEY_ID">;

/** The master key is only required (and only read) by the local backend. */
function secretBackendEnv(source: NodeJS.ProcessEnv, isDeployed: boolean): SecretBackendEnv {
  const backend = vaultBackend(source["VAULT_BACKEND"], isDeployed);
  const masterKey = source["VAULT_MASTER_KEY"];
  assertInstanceRoleOnly(source, backend);
  return {
    VAULT_BACKEND: backend,
    VAULT_MASTER_KEY: backend === LOCAL_BACKEND || present(masterKey) ? vaultKey(masterKey) : "",
    AGENTLAB_ENV: environmentName(source["AGENTLAB_ENV"], isDeployed),
    AWS_REGION: awsRegion(source["AWS_REGION"], backend),
    AWS_KMS_KEY_ID: kmsKeyId(source["AWS_KMS_KEY_ID"], backend, isDeployed),
  };
}

/** The only product helper that reads the environment. Callers use ConfigService. */
export function readAppEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const accessSecret = source["JWT_ACCESS_SECRET"];
  const refreshSecret = source["JWT_REFRESH_SECRET"];
  const sessionSecret = source["SESSION_SECRET"];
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
  const webBaseUrl = source["AGENTLAB_WEB_BASE_URL"];
  const resolvedNodeEnv = nodeEnvironment(nodeEnv);
  const isDeployed = runsDeployed(resolvedNodeEnv, source["AGENTLAB_ENV"]);
  return {
    ...secretBackendEnv(source, isDeployed),
    DATABASE_URL: databaseUrl(source["DATABASE_URL"], isDeployed),
    JWT_ACCESS_SECRET: signingSecret({ explicit: accessSecret, sessionSecret, purpose: "jwt-access", name: "JWT_ACCESS_SECRET" }),
    JWT_REFRESH_SECRET: signingSecret({ explicit: refreshSecret, sessionSecret, purpose: "jwt-refresh", name: "JWT_REFRESH_SECRET" }),
    GIT_BINARY: textOr(gitBinary, "/usr/bin/git"),
    LOGIN_THROTTLE_LIMIT: optionalNumber(throttle, DEFAULT_LOGIN_THROTTLE_LIMIT, "LOGIN_THROTTLE_LIMIT"),
    PORT: optionalNumber(port, 0, "PORT"),
    CORS_ORIGIN: textOr(corsOrigin, ""),
    TRUST_PROXY: textOr(trustProxy, ""),
    LOG_LEVEL: textOr(logLevel, "info"),
    NODE_ENV: resolvedNodeEnv,
    LOG_FILE: trimmed(logFile),
    LOG_FILE_RETENTION_DAYS: optionalNumber(logRetention, DEFAULT_LOG_FILE_RETENTION_DAYS, "LOG_FILE_RETENTION_DAYS"),
    AGENTLAB_LLM_BASE_URL: httpsUrl(llmBaseUrl, "AGENTLAB_LLM_BASE_URL"),
    AGENTLAB_LLM_MODEL: trimmed(llmModel),
    GITHUB_API_BASE_URL: httpsUrl(githubApi, "GITHUB_API_BASE_URL", DEFAULT_GITHUB_API_BASE_URL),
    AGENTLAB_WEB_BASE_URL: httpsUrl(webBaseUrl, "AGENTLAB_WEB_BASE_URL"),
    KNOWLEDGE_MCP_ALLOWED_HOSTS: hostAllowlist(source["KNOWLEDGE_MCP_ALLOWED_HOSTS"], "KNOWLEDGE_MCP_ALLOWED_HOSTS"),
    MCP_RESOURCE_BASE_URL: mcpResourceBaseUrl(source["MCP_RESOURCE_BASE_URL"], isDeployed),
  };
}
