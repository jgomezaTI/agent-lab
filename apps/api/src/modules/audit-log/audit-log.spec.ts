import { ForbiddenException, MethodNotAllowedException } from "@nestjs/common";
import type { AuditLogView } from "@agentlab/contracts/audit";
import { describe, expect, it } from "vitest";
import { TenantAccessService, type TenantContext } from "../authz/index.js";
import { AuditLogController } from "./audit-log.controller.js";
import { auditLogPermissions } from "./audit-log.permissions.js";
import { AuditLogService, csvCell, renderExport } from "./audit-log.service.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

const ROW: AuditLogView = {
  id: "a1",
  eventKey: "clients.customer_created",
  entityType: "Customer",
  recordId: A,
  actorId: "u1",
  customerId: A,
  result: "success",
  correlationId: "rid",
  metadata: { slug: "=cmd|calc" },
  createdAt: "2026-12-10T12:00:00.000Z",
};

function tenant(customerIds: string[]): Promise<TenantContext> {
  const scopes = { customerIdsFor: () => Promise.resolve(customerIds), grant: () => Promise.resolve() };
  const codes = auditLogPermissions.actions.map((action) => `auditoria:${action.code}`);
  return new TenantAccessService(scopes as never).contextFor({ sub: "u1", scopes: codes });
}

function service(): { logs: AuditLogService; queries: unknown[] } {
  const queries: unknown[] = [];
  const audit = {
    page: (query: unknown) => {
      queries.push(query);
      return Promise.resolve({ items: [ROW], total: 1 });
    },
    exportRows: (query: unknown) => {
      queries.push(query);
      return Promise.resolve([ROW, { ...ROW, id: "a2", customerId: null, correlationId: null }]);
    },
  };
  return { logs: new AuditLogService(audit as never), queries };
}

describe("AC-06 audit log query and export", () => {
  it("AC-06 neutralises spreadsheet formulas and quotes cells", () => {
    expect(csvCell("=SUM(A1)")).toBe(`"'=SUM(A1)"`);
    expect(csvCell('say "hi"')).toBe(`"say ""hi"""`);
    expect(csvCell("plain")).toBe(`"plain"`);
  });

  it("AC-06 renders CSV with a header and JSONL with one row per line", () => {
    const csv = renderExport([ROW], "csv").split("\r\n");
    expect(csv[0]).toBe("createdAt,eventKey,result,actorId,customerId,entityType,recordId,correlationId,metadata");
    expect(csv[1]).toContain(`"{""slug"":""=cmd|calc""}"`);
    expect(renderExport([ROW], "jsonl").trim().split("\n")).toHaveLength(1);
    expect(renderExport([], "jsonl")).toBe("");
  });

  it("AC-06 scopes queries to the tenant and rejects foreign customer filters (AC-03)", async () => {
    const scoped = await tenant([A]);
    const { logs, queries } = service();
    const page = await logs.list(scoped, { page: 1, pageSize: 20, sort: "at", order: "desc", customerId: A, eventKey: "clients.customer_created" });
    expect(page).toMatchObject({ total: 1, page: 1 });
    expect(JSON.stringify(queries[0])).toContain(A);
    await expect(logs.list(scoped, { page: 1, pageSize: 20, sort: "at", order: "desc", customerId: B })).rejects.toThrow(ForbiddenException);
  });

  it("AC-06 exports as a downloadable file with format and row count for the audit row", async () => {
    const file = await service().logs.export(await tenant([A]), { format: "csv" });
    expect(file).toMatchObject({ format: "csv", rowCount: 2 });
    expect(file.getHeaders()).toMatchObject({ type: "text/csv; charset=utf-8", disposition: 'attachment; filename="audit-logs.csv"' });
    const jsonl = await service().logs.export(await tenant([A]), { format: "jsonl" });
    expect(jsonl.getHeaders().type).toContain("ndjson");
  });

  it("AC-06 PUT, PATCH and DELETE handlers always throw 405", async () => {
    const { logs } = service();
    const controller = new AuditLogController(logs);
    expect(() => controller.replace()).toThrow(MethodNotAllowedException);
    expect(() => controller.modify()).toThrow(MethodNotAllowedException);
    expect(() => controller.remove()).toThrow(MethodNotAllowedException);
    const scoped = await tenant([A]);
    expect((await controller.list(scoped, { page: 1, pageSize: 20, sort: "at", order: "desc" })).total).toBe(1);
    expect((await controller.export(scoped, { format: "jsonl" })).rowCount).toBe(2);
  });
});
