import { Reflector } from "@nestjs/core";
import type { CallHandler, ExecutionContext } from "@nestjs/common";
import { lastValueFrom, of, throwError } from "rxjs";
import { describe, expect, it } from "vitest";
import { AuditDetailsResolver } from "./audit-details.service.js";
import { Audit, NoAudit } from "./audit.decorators.js";
import { AuditInterceptor } from "./audit.interceptor.js";
import { AuditRepository } from "./audit.repository.js";
import { AuditService } from "./audit.service.js";

const CREATED_KEY = "clients.customer_created";
const SESSION = "Session";
const REFRESH_KEY = "auth.refresh";

class Probe {
  @Audit("auth.login_succeeded", { onFailure: "auth.login_failed", entity: SESSION })
  login(): void {}

  @Audit("vault.secret_tested", { entity: "SecretReference", resultField: "isOk" })
  test(): void {}

  @Audit("clients.customer_deleted", { entity: "Customer" })
  remove(): void {}

  @Audit(REFRESH_KEY, { entity: SESSION, isTransactional: false })
  refresh(): void {}

  @NoAudit("read-only probe")
  read(): void {}
}

function context(handler: keyof Probe, request: Record<string, unknown>): ExecutionContext {
  return {
    getHandler: (): unknown => Reflect.get(Probe.prototype, handler),
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function interceptor(options: { shouldFailWrite?: boolean } = {}): { subject: AuditInterceptor; rows: Record<string, unknown>[] } {
  const rows: Record<string, unknown>[] = [];
  let isInside = false;
  const audit = {
    record: (row: Record<string, unknown>) => {
      if (options.shouldFailWrite === true && isInside) return Promise.reject(new Error("audit insert failed"));
      return Promise.resolve(rows.push({ ...row, isInside }));
    },
  };
  const unitOfWork = {
    run: async (work: () => Promise<unknown>) => {
      isInside = true;
      try {
        return await work();
      } finally {
        isInside = false;
      }
    },
  };
  return { subject: new AuditInterceptor(new Reflector(), audit as never, new AuditDetailsResolver(), unitOfWork as never), rows };
}

describe("AC-06 audit interceptor writes one row per audited mutation", () => {
  it("AC-06 records success with correlationId, actor and customer", async () => {
    const { subject, rows } = interceptor();
    const next: CallHandler = { handle: () => of({ id: "c1" }) };
    const request = { id: "rid", user: { sub: "u1" }, params: { id: "c1" } };
    await lastValueFrom(await subject.intercept(context("remove", request), next));
    expect(rows[0]).toMatchObject({ eventKey: "clients.customer_deleted", result: "success", actorId: "u1", customerId: "c1", correlationId: "rid", isInside: true });
  });

  it("AC-06 a failed audit insert fails the request (the mutation rolls back) and is recorded outside", async () => {
    const { subject, rows } = interceptor({ shouldFailWrite: true });
    const request = { id: "rid", user: { sub: "u1" }, params: { id: "c1" } };
    await expect(subject.intercept(context("remove", request), { handle: () => of({ id: "c1" }) })).rejects.toThrow("audit insert failed");
    expect(rows).toEqual([expect.objectContaining({ result: "failure", isInside: false })]);
  });

  it("AC-01 records the onFailure key as denied when the handler throws", async () => {
    const { subject, rows } = interceptor();
    const next: CallHandler = { handle: () => throwError(() => new Error("bad credentials")) };
    await expect(subject.intercept(context("login", { body: {} }), next)).rejects.toThrow("bad credentials");
    expect(rows[0]).toMatchObject({ eventKey: "auth.login_failed", result: "denied", actorId: "anonymous", correlationId: null, isInside: false });
  });

  it("AC-04 a falsy result field records a failure without onFailure", async () => {
    const { subject, rows } = interceptor();
    await lastValueFrom(await subject.intercept(context("test", { user: { sub: "" } }), { handle: () => of({ id: "s1", isOk: false }) }));
    expect(rows[0]).toMatchObject({ eventKey: "vault.secret_tested", result: "failure", actorId: "anonymous" });
  });

  it("AC-01 a non-transactional handler runs outside the request transaction, so its writes survive a throw", async () => {
    const { subject, rows } = interceptor();
    let isHandlerInside: boolean | null = null;
    const next: CallHandler = {
      handle: () => {
        isHandlerInside = rows.length > 0;
        return throwError(() => new Error("reused refresh token"));
      },
    };
    await expect(subject.intercept(context("refresh", { body: {} }), next)).rejects.toThrow("reused refresh token");
    expect(isHandlerInside).toBe(false);
    expect(rows).toEqual([expect.objectContaining({ eventKey: REFRESH_KEY, result: "failure", isInside: false })]);
    await lastValueFrom(await subject.intercept(context("refresh", {}), { handle: () => of({ csrfToken: "x" }) }));
    expect(rows.at(-1)).toMatchObject({ eventKey: REFRESH_KEY, result: "success", isInside: false });
  });

  it("AC-06 skips @NoAudit handlers", async () => {
    const { subject, rows } = interceptor();
    await lastValueFrom(await subject.intercept(context("read", {}), { handle: () => of(1) }));
    expect(rows).toHaveLength(0);
  });
});

describe("AC-06 audit service and append-only repository", () => {
  const stored = {
    id: "a1",
    action: CREATED_KEY,
    entity: "activity",
    entityType: "Customer",
    entityId: "c1",
    actorId: "u1",
    subjectId: "c1",
    customerId: "c1",
    correlationId: "rid",
    result: "success",
    metadata: { slug: "enaex", count: 2 },
    at: new Date("2026-12-10T12:00:00Z"),
  };

  it("AC-06 inserts masked rows and reads pages newest first", async () => {
    const inserted: unknown[] = [];
    const queries: unknown[] = [];
    const prisma = {
      auditLog: {
        create: (args: unknown) => Promise.resolve(inserted.push(args)),
        findMany: (args: unknown) => {
          queries.push(args);
          return Promise.resolve([stored, { ...stored, metadata: null }]);
        },
        count: () => Promise.resolve(2),
      },
      $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
    };
    const service = new AuditService(new AuditRepository(prisma as never));
    await service.record({ eventKey: CREATED_KEY, result: "success", actorId: "u1", subjectId: null, metadata: { contact: "ana@enaex.cl" } });
    expect(JSON.stringify(inserted[0])).toContain("a***@enaex.cl");
    const page = await service.page({ scope: {}, from: "2026-12-01T00:00:00Z", to: "2026-12-31T00:00:00Z", actorId: "u1", eventKey: CREATED_KEY, customerId: "c1" }, { skip: 0, take: 20, order: "desc" });
    expect(page.total).toBe(2);
    expect(page.items[0]).toMatchObject({ eventKey: CREATED_KEY, recordId: "c1", metadata: { slug: "enaex", count: "2" } });
    expect(page.items[1]?.metadata).toEqual({});
    expect((await service.exportRows({ scope: {} })).length).toBe(2);
    expect(JSON.stringify(queries[1])).toContain('"take":10000');
    expect(Object.getOwnPropertyNames(AuditRepository.prototype).sort()).toEqual(["constructor", "insert", "insertDetached", "page"]);
  });
});
