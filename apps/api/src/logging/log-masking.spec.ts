import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import { pinoHttp } from "pino-http";
import { describe, expect, it } from "vitest";
import { pinoHttpOptions, pathOnly } from "./pino-options.js";

const EMAIL = ["ana.perez", "enaex.cl"].join("@");
const RUT = "12.345.678-5";
const SECRET = ["whsec", "log", "canary", "91c2"].join("-");
const TOKEN = ["jira", "token", "canary", "3b7d"].join("-");

type Captured = { lines: string[]; stream: Writable };

function capture(): Captured {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(chunk.toString());
      done();
    },
  });
  return { lines, stream };
}

type Handler = (req: IncomingMessage & { log: { info: (...args: unknown[]) => void } }, res: ServerResponse) => void;

async function serve(handler: Handler): Promise<{ server: Server; url: string }> {
  const server = createServer(handler as never);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  return { server, url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}` };
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
}

describe("016/AC-06 webhook logs never carry PII, secrets or tokens", () => {
  it("AC-06 a Jira webhook request through the real pino-http middleware logs masked text and no headers, query or secrets", async () => {
    // covers: AC-06
    const { lines, stream } = capture();
    const logger = pinoHttp(pinoHttpOptions({ LOG_LEVEL: "info", NODE_ENV: "production", LOG_FILE: "", LOG_FILE_RETENTION_DAYS: 7 }) as never, stream);
    const { server, url } = await serve((req, res) => {
      logger(req, res);
      req.log.info({ event: "jira_intake.webhook_received", summary: `Reportado por ${EMAIL} RUT ${RUT}`, apiToken: TOKEN, headers: req.headers }, `issue de ${EMAIL}`);
      req.log.info(`texto libre ${RUT}`);
      res.writeHead(202).end("{}");
    });
    const response = await fetch(`${url}/api/v1/integrations/jira/webhook/c1?email=${EMAIL}&token=${TOKEN}`, {
      method: "POST",
      headers: { "x-agentlab-webhook-secret": SECRET, authorization: `Bearer ${TOKEN}`, cookie: `sid=${TOKEN}` },
      body: JSON.stringify({ reporter: EMAIL }),
    }).finally(() => closeServer(server));
    expect(response.status).toBe(202);
    const output = lines.join("");
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const leaked of [EMAIL, RUT, SECRET, TOKEN, "12.345.678", "x-agentlab-webhook-secret\":\"w"]) expect(output).not.toContain(leaked);
    expect(output).toContain("a***@enaex.cl");
    expect(output).toContain("**.***.***-*");
    expect(output).toContain("\"url\":\"/api/v1/integrations/jira/webhook/c1\"");
    expect(output).toContain("\"statusCode\":202");
  });

  it("AC-06 strips the query string and masks PII in the logged path", () => {
    // covers: AC-06
    expect(pathOnly(`/x/${EMAIL}?token=${TOKEN}`)).toBe("/x/a***@enaex.cl");
    expect(pathOnly(undefined)).toBeUndefined();
  });
});
