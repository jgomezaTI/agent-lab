import { activityTypeFilter, requireAuditEventKey } from "@agentlab/contracts/audit";
import { describe, expect, it } from "vitest";
import { ConflictProblem } from "../../http/problem.js";
import { AuditDetailsResolver } from "./audit-details.service.js";
import { maskPii, publicAuditMetadata } from "./audit.service.js";

describe("activity type filter", () => {
  it("lists a declared catalog event", () => {
    const login = activityTypeFilter().find((option) => option.key === "auth.login_succeeded");
    expect(login).toEqual({
      key: "auth.login_succeeded",
      i18nKey: "activity.events.auth.login_succeeded",
      tone: "success",
    });
  });

  it("rejects an event key that is not in the catalog", () => {
    expect(() => requireAuditEventKey("language.changed")).toThrow(/undeclared audit event/);
  });
});

describe("AC-04 audit metadata never stores secrets or raw PII", () => {
  it("rejects secret-like metadata keys", () => {
    expect(() => publicAuditMetadata({ password: "x" })).toThrow(/rejects password/);
    expect(() => publicAuditMetadata({ value: "x" })).toThrow(/rejects value/);
    expect(() => publicAuditMetadata({ ciphertext: "x" })).toThrow(/rejects ciphertext/);
  });

  it("masks emails and Chilean RUTs", () => {
    expect(maskPii("contacto juan.perez@enaex.cl")).toBe("contacto j***@enaex.cl");
    expect(maskPii("rut 12.345.678-9 y 9876543-k")).toBe("rut **.***.***-* y **.***.***-*");
  });
});

describe("AC-06 audit details resolver", () => {
  const resolver = new AuditDetailsResolver();

  it("uses the record id as customerId for Customer events and records changed fields", () => {
    const details = resolver.resolve(
      { entity: "Customer", shouldRecordChangedFields: true },
      { body: { status: "inactive", displayName: "Enaex" }, params: { id: "c1" } },
      { id: "c1" },
    );
    expect(details).toMatchObject({ customerId: "c1", recordId: "c1", entityType: "Customer", isFailed: false });
    expect(details.metadata).toEqual({ changedFields: "displayName,status" });
  });

  it("marks a result field of `failed` or `false` as a failure", () => {
    const failed = resolver.resolve({ resultField: "status" }, {}, { status: "failed", customerId: "c2" });
    expect(failed).toMatchObject({ isFailed: true, customerId: "c2" });
    expect(resolver.resolve({ resultField: "ok" }, {}, { ok: false }).isFailed).toBe(true);
  });

  it("hashes the client ip instead of storing it", () => {
    const details = resolver.resolve({ shouldRecordRequestMeta: true }, { ip: "10.0.0.1", headers: { "user-agent": "vitest" } }, {});
    expect(details.metadata["ipFingerprint"]).toMatch(/^[0-9a-f]{16}$/);
    expect(JSON.stringify(details.metadata)).not.toContain("10.0.0.1");
  });

  it("024 AC-01 records presentFields booleans and error denial metadata cleanly", () => {
    const created = resolver.resolve(
      { entity: "Customer", fields: { slug: "slug" }, presentFields: { hasMcpDefaults: "mcpGithubOwner" } },
      {},
      { id: "c1", slug: "enaex", mcpGithubOwner: "mas-consultores" },
    );
    expect(created.metadata).toEqual({ slug: "enaex", hasMcpDefaults: "true" });

    const denied = resolver.resolveWithError({
      options: { entity: "SecretReference", onFailure: "vault.secret_revoked" },
      request: { params: { id: "s1" } },
      result: undefined,
      error: new ConflictProblem({
        reason: "bound_to_customer_mcp_config",
        path: "secretRefId",
        message: "vault.revokeBlockedByCustomerMcp",
        customerId: "c1",
      }),
    });
    expect(denied).toMatchObject({
      customerId: "c1",
      recordId: "s1",
      entityType: "SecretReference",
      metadata: { reason: "bound_to_customer_mcp_config" },
    });
  });
});
