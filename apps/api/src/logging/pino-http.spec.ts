import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";
import { pinoHttpOptions, type LogEnv } from "./pino-options.js";

const KNOWN_ID = "22222222-2222-4222-8222-222222222222";
const PROD = "production";

function env(partial: Partial<LogEnv>): LogEnv {
  return { LOG_LEVEL: "info", NODE_ENV: PROD, LOG_FILE: "", LOG_FILE_RETENTION_DAYS: 7, ...partial };
}

function targets(options: ReturnType<typeof pinoHttpOptions>): string[] {
  const transport = options.transport;
  if (transport === undefined || !("targets" in transport)) return [];
  return transport.targets.map((item) => item.target);
}

describe("pino-http options", () => {
  it("rolls to a file next to stdout (JSON in production, pretty elsewhere)", () => {
    const prod = targets(pinoHttpOptions(env({ LOG_FILE: "/tmp/api.log" })));
    const dev = targets(pinoHttpOptions(env({ LOG_FILE: "/tmp/api.log", NODE_ENV: "development" })));
    expect(prod).toEqual(["pino/file", "pino-roll"]);
    expect(dev[0]).toContain("pino-pretty");
    expect(dev[1]).toBe("pino-roll");
  });

  it("propagates a valid x-request-id (string or first array value) and exposes it as requestId", () => {
    const options = pinoHttpOptions(env({}));
    const headers: string[] = [];
    const res = { setHeader: (_name: string, value: string) => headers.push(value) } as unknown as ServerResponse;
    expect(options.genReqId({ headers: { "x-request-id": KNOWN_ID } } as unknown as IncomingMessage, res)).toBe(KNOWN_ID);
    expect(options.genReqId({ headers: { "x-request-id": [KNOWN_ID, "x"] } } as unknown as IncomingMessage, res)).toBe(KNOWN_ID);
    expect(headers).toEqual([KNOWN_ID, KNOWN_ID]);
    expect(options.customProps({ id: KNOWN_ID } as IncomingMessage & { id?: string })).toEqual({ requestId: KNOWN_ID });
  });

  it("redacts object arguments before logging and passes plain messages through", () => {
    const options = pinoHttpOptions(env({}));
    const seen: unknown[][] = [];
    const method = (...args: unknown[]): void => {
      seen.push(args);
    };
    options.hooks.logMethod([{ password: "hunter2" }, "msg"], method);
    options.hooks.logMethod(["plain"], method);
    expect(JSON.stringify(seen[0])).not.toContain("hunter2");
    expect(seen[1]).toEqual(["plain"]);
  });
});
