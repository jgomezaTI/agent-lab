import { isAbsolute } from "node:path";
import { z } from "zod";
import { CLIENT_ID_PATTERN, HARD_TIMEOUT_MS, MIN_BEARER_TOKEN_CHARS } from "./limits.js";

const MAX_PORT = 65_535;
const DEFAULT_PORT = 8080;
/** The `.env.example` placeholder (and similar) must never boot a server. */
const PLACEHOLDER = /change[_-]?me|placeholder|example/i;
const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;

const configSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(MAX_PORT).default(DEFAULT_PORT),
  CLIENT_ID: z.string().regex(CLIENT_ID_PATTERN),
  CORPUS_DIR: z.string().min(1).refine(isAbsolute, "CORPUS_DIR must be an absolute path"),
  MCP_BEARER_TOKEN: z.string().min(MIN_BEARER_TOKEN_CHARS).refine((value) => !PLACEHOLDER.test(value), "MCP_BEARER_TOKEN is a placeholder"),
  LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().positive().default(HARD_TIMEOUT_MS),
}).strict();

export interface KnowledgeConfig {
  readonly port: number;
  readonly clientId: string;
  readonly corpusDir: string;
  readonly bearerToken: string;
  readonly logLevel: (typeof LOG_LEVELS)[number];
  /** Effective tool timeout: never above the 10 s contract limit. */
  readonly timeoutMs: number;
}

/** Thrown at boot; lists only the variable names that failed, never their values. */
export class ConfigError extends Error {
  constructor(readonly names: readonly string[]) {
    super(`invalid configuration: ${names.join(", ")}`);
    this.name = "ConfigError";
  }
}

/** Parses the six FR-007 variables. Unknown variables are ignored; values are never echoed. */
export function parseConfig(env: Readonly<Record<string, string | undefined>>): KnowledgeConfig {
  const parsed = configSchema.safeParse({
    PORT: env["PORT"] === "" ? undefined : env["PORT"],
    CLIENT_ID: env["CLIENT_ID"],
    CORPUS_DIR: env["CORPUS_DIR"],
    MCP_BEARER_TOKEN: env["MCP_BEARER_TOKEN"],
    LOG_LEVEL: env["LOG_LEVEL"] === "" ? undefined : env["LOG_LEVEL"],
    UPSTREAM_TIMEOUT_MS: env["UPSTREAM_TIMEOUT_MS"] === "" ? undefined : env["UPSTREAM_TIMEOUT_MS"],
  });
  if (!parsed.success) throw new ConfigError([...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))].sort());
  const data = parsed.data;
  return {
    port: data.PORT,
    clientId: data.CLIENT_ID,
    corpusDir: data.CORPUS_DIR,
    bearerToken: data.MCP_BEARER_TOKEN,
    logLevel: data.LOG_LEVEL,
    timeoutMs: Math.min(data.UPSTREAM_TIMEOUT_MS, HARD_TIMEOUT_MS),
  };
}

/** The only reader of `process.env` in this package. */
export function configFromProcess(): KnowledgeConfig {
  return parseConfig(process.env);
}
