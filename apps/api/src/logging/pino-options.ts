import type { IncomingMessage, ServerResponse } from "node:http";
import { createRequire } from "node:module";
import pino from "pino";
import { assignRequestId } from "./request-id.js";
import { maskPiiText } from "./pii.js";
import { redactSensitive } from "./redact.js";

const require = createRequire(import.meta.url);

export type LogEnv = {
  LOG_LEVEL: string;
  NODE_ENV: string;
  LOG_FILE: string;
  LOG_FILE_RETENTION_DAYS: number;
};

function rollOptions(file: string, days: number): Record<string, unknown> {
  return { file, frequency: "daily", mkdir: true, limit: { count: days } };
}

type LogMethod = (this: unknown, ...args: unknown[]) => void;

type SerializedRequest = { id?: unknown; method?: string | undefined; url?: string | undefined };
type SerializedResponse = { statusCode?: number | null; raw?: { statusCode?: number } };

type PinoHttp = {
  level: string;
  serializers: {
    req: (req: SerializedRequest) => SerializedRequest;
    res: (res: SerializedResponse) => SerializedResponse;
  };
  customProps: (req: IncomingMessage & { id?: string }) => { requestId: string | undefined };
  genReqId: (req: IncomingMessage, res: ServerResponse) => string;
  hooks: { logMethod: (this: unknown, args: readonly unknown[], method: LogMethod) => void };
  transport?:
    | { target: string; options: Record<string, unknown> }
    | { targets: Array<{ target: string; options: Record<string, unknown> }> };
};

/** Every argument is redacted: objects by key, strings by email/RUT masking (016 FR-008). */
function redactArgs(args: readonly unknown[]): readonly unknown[] {
  return args.map((arg) => redactSensitive(arg));
}

/** The request line without its query string: query parameters may carry PII or tokens. */
export function pathOnly(url: string | undefined): string | undefined {
  return url === undefined ? undefined : maskPiiText(url.split("?")[0] ?? "");
}

/** pino-http request/response bindings bypass the logMethod hook: keep only non-sensitive fields. */
const SERIALIZERS: PinoHttp["serializers"] = {
  req: (req) => ({ id: req.id, method: req.method, url: pathOnly(req.url) }),
  res: (res) => ({ statusCode: res.raw?.statusCode ?? res.statusCode ?? null }),
};

export function pinoHttpOptions(env: LogEnv): PinoHttp {
  const base: PinoHttp = {
    level: env.LOG_LEVEL,
    serializers: SERIALIZERS,
    customProps: (req: IncomingMessage & { id?: string }) => ({ requestId: req.id }),
    genReqId: (req: IncomingMessage, res: ServerResponse) => {
      const raw = req.headers["x-request-id"];
      return assignRequestId(Array.isArray(raw) ? raw[0] : raw, (name, value) => {
        res.setHeader(name, value);
      });
    },
    hooks: {
      logMethod(this: unknown, args: readonly unknown[], method: LogMethod) {
        method.apply(this, [...redactArgs(args)]);
      },
    },
  };
  const file = env.LOG_FILE.trim();
  const pretty = { target: require.resolve("pino-pretty"), options: { ["singleLine"]: true } };
  if (file.length === 0) {
    if (env.NODE_ENV === "production") return base;
    return { ...base, transport: pretty };
  }
  const stdout = env.NODE_ENV === "production"
    ? { target: "pino/file", options: { destination: process.stdout.fd } }
    : pretty;
  const rolled = { target: "pino-roll", options: rollOptions(file, env.LOG_FILE_RETENTION_DAYS) };
  return { ...base, transport: { targets: [stdout, rolled] } };
}

type RollStream = {
  end: () => void;
  on: (event: "ready" | "finish" | "error", listener: (error?: Error) => void) => void;
};

type FlushableLogger = {
  info: (record: Record<string, unknown>) => void;
  flush: (callback: (error?: Error) => void) => void;
};

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error("pino-roll falló");
}

function onceStream(stream: RollStream, event: "ready" | "finish"): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.on(event, () => {
      resolve();
    });
    stream.on("error", (error) => {
      reject(asError(error));
    });
  });
}

/** Escribe una línea JSON ya ocultada. Sin ruta no abre ningún archivo. */
export async function writeRolledLog(env: LogEnv, record: Record<string, unknown>): Promise<void> {
  if (env.LOG_FILE.trim().length === 0) return;
  const open = require("pino-roll") as (options: Record<string, unknown>) => Promise<RollStream>;
  const stream = await open(rollOptions(env.LOG_FILE, env.LOG_FILE_RETENTION_DAYS));
  await onceStream(stream, "ready");
  const logger = pino({
    hooks: {
      logMethod(this: unknown, args: unknown[], method: LogMethod) {
        method.apply(this, [...redactArgs(args)]);
      },
    },
  }, stream as unknown as pino.DestinationStream) as unknown as FlushableLogger;
  logger.info(record);
  await new Promise<void>((resolve, reject) => {
    logger.flush((error) => {
      if (error) {
        reject(asError(error));
        return;
      }
      resolve();
    });
  });
  const finished = onceStream(stream, "finish");
  stream.end();
  await finished;
}
