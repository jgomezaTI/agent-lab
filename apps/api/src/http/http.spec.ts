import { ConflictException, ForbiddenException, HttpException, NotFoundException, UnauthorizedException, type ArgumentsHost } from "@nestjs/common";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { isoOrNull, pageWindow, rethrowConflict, toPage } from "./page.js";
import { ProblemFilter } from "./problem.filter.js";
import { denialOf, fieldErrorsFrom, fieldErrorsOf, problemBody, problemCodeOf, statusOf, ValidationProblem } from "./problem.js";
import { zodPipe } from "./zod.pipe.js";

const CLIENTS_PATH = "/api/v1/clients";

class Captured {
  status?: number;
  type?: string;
  body?: Record<string, unknown>;

  record(patch: Partial<Pick<Captured, "status" | "type" | "body">>): void {
    Object.assign(this, patch);
  }
}

function host(request: Record<string, unknown>, captured: Captured): ArgumentsHost {
  const response = {
    status(code: number) {
      captured.record({ status: code });
      return response;
    },
    type(value: string) {
      captured.record({ type: value });
      return response;
    },
    json(body: Record<string, unknown>) {
      captured.record({ body });
      return response;
    },
  };
  return { switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }) } as unknown as ArgumentsHost;
}

function filterWithAudit(): { filter: ProblemFilter; rows: Record<string, unknown>[] } {
  const rows: Record<string, unknown>[] = [];
  const audit = { record: (row: Record<string, unknown>) => Promise.resolve(rows.push(row)) };
  return { filter: new ProblemFilter(audit as never), rows };
}

describe("AC-01 RFC 9457 problem details and security audit", () => {
  it("AC-01 answers 401 as problem+json and records authz.access_denied", async () => {
    const { filter, rows } = filterWithAudit();
    const captured = new Captured();
    const request = { id: "rid-1", method: "GET", originalUrl: "/api/v1/clients?page=1" };
    await filter.catch(new UnauthorizedException({ reason: "unauthenticated" }), host(request, captured));
    expect(captured).toMatchObject({ status: 401, type: "application/problem+json" });
    expect(captured.body).toMatchObject({ status: 401, title: "Unauthorized", instance: CLIENTS_PATH, correlationId: "rid-1" });
    expect(rows[0]).toMatchObject({ eventKey: "authz.access_denied", result: "denied", actorId: "anonymous" });
    expect(rows[0]?.["metadata"]).toMatchObject({ route: "GET /api/v1/clients", reason: "unauthenticated" });
  });

  it("AC-01 records the required permission and tenant of a 403", async () => {
    const { filter, rows } = filterWithAudit();
    const request = { id: "rid-2", method: "POST", originalUrl: "/api/v1/secrets", user: { sub: "u9" } };
    const error = new ForbiddenException({ reason: "tenant", requiredPermission: "secretos:crear", customerId: "c1" });
    await filter.catch(error, host(request, new Captured()));
    expect(rows[0]).toMatchObject({ actorId: "u9", customerId: "c1" });
    expect(rows[0]?.["metadata"]).toMatchObject({ requiredPermission: "secretos:crear" });
  });

  it("AC-03 audits a tenant 404 but not a plain 404, and skips self-audited login", async () => {
    const { filter, rows } = filterWithAudit();
    await filter.catch(new NotFoundException({ reason: "tenant" }), host({ method: "GET", originalUrl: "/api/v1/x" }, new Captured()));
    await filter.catch(new NotFoundException({ reason: "not_found" }), host({ method: "GET", originalUrl: "/api/v1/x" }, new Captured()));
    await filter.catch(new UnauthorizedException(), host({ method: "POST", originalUrl: "/api/v1/auth/login" }, new Captured()));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["metadata"]).toMatchObject({ reason: "tenant", status: "404" });
  });

  it("AC-01 maps validation errors to 422 with field errors and unknown errors to 500", async () => {
    const { filter } = filterWithAudit();
    const captured = new Captured();
    const zodError = z.object({ slug: z.string() }).safeParse({}).error;
    await filter.catch(zodError, host({ method: "POST", originalUrl: CLIENTS_PATH }, captured));
    expect(captured.status).toBe(422);
    expect(captured.body?.["errors"]).toEqual([expect.objectContaining({ path: "slug" })]);
    const crashed = new Captured();
    await filter.catch(new Error("boom"), host({ method: "GET", originalUrl: CLIENTS_PATH }, crashed));
    expect(crashed.status).toBe(500);
    expect(crashed.body?.["correlationId"]).toBe("unavailable");
    expect(JSON.stringify(crashed.body)).not.toContain("boom");
  });

  it("AC-01 helper functions build problem bodies safely", () => {
    expect(statusOf(new ConflictException())).toBe(409);
    expect(statusOf("x")).toBe(500);
    expect(denialOf("x")).toEqual({ reason: "", requiredPermission: "", customerId: "" });
    expect(denialOf(new HttpException({ code: 1 }, 400))).toEqual({ reason: "", requiredPermission: "", customerId: "" });
    expect(problemBody({ status: 418, instance: "/x", correlationId: "c", detail: "d" })).toMatchObject({ title: "Error", detail: "d" });
    expect(fieldErrorsOf(new ValidationProblem([{ path: "a", code: "custom", message: "m" }]))).toHaveLength(1);
    expect(fieldErrorsOf(new Error("x"))).toBeUndefined();
    const parsed = z.object({ items: z.array(z.string()) }).safeParse({ items: [1] });
    expect(fieldErrorsFrom(parsed.error ?? new z.ZodError([]))[0]?.path).toBe("items.0");
  });

  it("AC-01 the zod pipe returns parsed data or throws a 422 ValidationProblem", () => {
    const pipe = zodPipe(z.object({ page: z.coerce.number().default(1) }).strict());
    expect(pipe.transform({})).toEqual({ page: 1 });
    expect(() => pipe.transform({ extra: true })).toThrow(ValidationProblem);
  });
});

describe("AC-02 pagination helpers", () => {
  it("AC-02 computes skip/take/orderBy and the page envelope", () => {
    expect(pageWindow({ page: 3, pageSize: 20, sort: "slug", order: "desc" })).toEqual({ skip: 40, take: 20, orderBy: { slug: "desc" } });
    expect(toPage(["a"], 41, { page: 3, pageSize: 20 })).toEqual({ items: ["a"], total: 41, page: 3, pageSize: 20 });
    expect(isoOrNull(null)).toBeNull();
    expect(isoOrNull(new Date("2026-12-10T00:00:00Z"))).toBe("2026-12-10T00:00:00.000Z");
  });

  it("AC-02 turns a unique violation into 409 and rethrows anything else", () => {
    expect(() => rethrowConflict({ code: "P2002" }, "slug_taken")).toThrow(ConflictException);
    expect(() => rethrowConflict(new Error("other"), "slug_taken")).toThrow("other");
    expect(() => rethrowConflict(null, "x")).toThrow();
  });

  it("026 AC-15 maps origin/csrf 403 through problemCodeOf and ProblemFilter without leaking Origin/Host", async () => {
    const ORIGIN_REJECTED = "origin_rejected";
    const CSRF_REJECTED = "csrf_rejected";
    const LOGIN = "/api/v1/auth/login";
    expect(problemCodeOf(403, "origin")).toBe(ORIGIN_REJECTED);
    expect(problemCodeOf(403, "csrf")).toBe(CSRF_REJECTED);
    expect(problemCodeOf(403, "permission")).toBeUndefined();
    expect(problemCodeOf(401, "origin")).toBeUndefined();

    const { filter } = filterWithAudit();
    const originCaptured = new Captured();
    await filter.catch(
      new ForbiddenException({ reason: "origin" }),
      host(
        { id: "rid-origin", method: "POST", originalUrl: LOGIN, headers: { origin: "https://evil-origin.test", host: "internal-api.local:3000" } },
        originCaptured,
      ),
    );
    expect(originCaptured.status).toBe(403);
    expect(originCaptured.body?.["code"]).toBe(ORIGIN_REJECTED);
    const originJson = JSON.stringify(originCaptured.body);
    expect(originJson).not.toContain("evil-origin.test");
    expect(originJson).not.toContain("internal-api.local:3000");

    const csrfCaptured = new Captured();
    await filter.catch(
      new ForbiddenException({ reason: "csrf" }),
      host({ id: "rid-csrf", method: "POST", originalUrl: CLIENTS_PATH }, csrfCaptured),
    );
    expect(csrfCaptured.status).toBe(403);
    expect(csrfCaptured.body?.["code"]).toBe(CSRF_REJECTED);

    const permCaptured = new Captured();
    await filter.catch(
      new ForbiddenException({ reason: "permission", requiredPermission: "clients:crear" }),
      host({ id: "rid-perm", method: "POST", originalUrl: CLIENTS_PATH }, permCaptured),
    );
    expect(permCaptured.status).toBe(403);
    expect(permCaptured.body?.["code"]).toBeUndefined();
  });
});
