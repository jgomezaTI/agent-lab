import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HealthRepository } from "../src/modules/health/health.repository.js";
import { bootApp, resetDatabase, server } from "./support/harness.e2e.js";
import { startPgProxy, type PgProxy } from "./support/pg-proxy.e2e.js";

/** Database probe double: the readiness answer is driven by the test, and every call is counted. */
class SwitchableDatabase {
  isDown = false;
  calls = 0;

  ping(): Promise<boolean> {
    this.calls += 1;
    return this.isDown ? Promise.reject(new Error("connection refused")) : Promise.resolve(true);
  }
}

describe("AC-05 root liveness and readiness probes", () => {
  let app: INestApplication;
  const database = new SwitchableDatabase();

  beforeAll(async () => {
    resetDatabase();
    app = await bootApp(undefined, [[HealthRepository, database]]);
  });

  afterAll(async () => {
    await app.close();
  });

  it("AC-05 /healthz and /readyz answer 200 without a session when PostgreSQL and the vault are up", async () => {
    const live = await request(server(app)).get("/healthz");
    expect(live.status).toBe(200);
    expect(live.body).toEqual({ status: "ok" });
    const ready = await request(server(app)).get("/readyz");
    expect(ready.status).toBe(200);
    expect(ready.body).toEqual({ status: "ready", checks: { database: "up", vault: "up" } });
  });

  it("AC-05 /readyz answers 503 with no error text when PostgreSQL is down, while /healthz stays 200 and never touches it", async () => {
    database.isDown = true;
    const ready = await request(server(app)).get("/readyz");
    expect(ready.status).toBe(503);
    expect(ready.body).toEqual({ status: "unavailable", checks: { database: "down", vault: "up" } });
    expect(ready.text).not.toContain("connection refused");
    const before = database.calls;
    const live = await request(server(app)).get("/healthz");
    expect(live.status).toBe(200);
    expect(database.calls).toBe(before);
    database.isDown = false;
  });

  it("AC-05 the versioned /api/v1/health endpoint keeps working and probes stay outside the global prefix", async () => {
    expect((await request(server(app)).get("/api/v1/health")).status).toBe(200);
    expect((await request(server(app)).get("/api/v1/healthz")).status).toBe(404);
  });
});

describe("AC-05 probes with the real PostgreSQL connection cut (no repository double)", () => {
  let app: INestApplication;
  let proxy: PgProxy;

  beforeAll(async () => {
    resetDatabase();
    proxy = await startPgProxy(process.env["DATABASE_URL"] ?? "");
    process.env["DATABASE_URL"] = proxy.url;
    app = await bootApp();
  });

  afterAll(async () => {
    await app.close();
    process.env["DATABASE_URL"] = process.env["SEED_DATABASE_URL"];
  });

  it("AC-05 /healthz does no database IO at all, not even a throttle bucket, while PostgreSQL is up", async () => {
    // covers: AC-05
    expect((await request(server(app)).get("/readyz")).status).toBe(200);
    const before = proxy.bytesToDatabase();
    for (let probe = 0; probe < 3; probe += 1) expect((await request(server(app)).get("/healthz")).status).toBe(200);
    expect(proxy.bytesToDatabase()).toBe(before);
  });

  it("AC-05 with PostgreSQL unreachable /healthz stays 200, /readyz is 503 with no error text and /api/v1/health stays 200", async () => {
    // covers: AC-05
    await proxy.cut();
    const live = await request(server(app)).get("/healthz");
    expect(live.status).toBe(200);
    expect(live.body).toEqual({ status: "ok" });
    const ready = await request(server(app)).get("/readyz");
    expect(ready.status).toBe(503);
    expect(ready.body).toEqual({ status: "unavailable", checks: { database: "down", vault: "up" } });
    expect(ready.text).not.toMatch(/ECONNREFUSED|ECONNRESET|connect|prisma|terminated/i);
    expect((await request(server(app)).get("/api/v1/health")).status).toBe(200);
  });
});
