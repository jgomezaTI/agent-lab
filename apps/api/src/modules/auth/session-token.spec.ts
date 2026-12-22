import { MCP_PATH, MCP_RESOURCE, MCP_ROUTE } from "../../http/routes.js";
import { describe, expect, it } from "vitest";
import { accessTokenStillValid, businessScopes, isAdminPermissionCode, isMcpTransport, refreshIssuedAfterPasswordChange, restrictedSessionAllows, type SessionStamp } from "./session.token.js";

const CHANGED = new Date("2026-12-10T12:00:00Z");
const BEFORE = CHANGED.getTime() / 1000 - 60;
const AFTER = CHANGED.getTime() / 1000 + 60;

function stamp(partial: Partial<SessionStamp> = {}): SessionStamp {
  return { tokenVersion: 1, passwordChangedAt: null, shouldChangePassword: false, ...partial };
}

const AUDIT_VIEW = "auditoria:ver";
const CLIENTS_VIEW = "clients:ver";

describe("AC-01 session token rules", () => {
  it("AC-01 a forced password change grants no business scopes", () => {
    const permissions = [{ permission: { code: CLIENTS_VIEW } }];
    expect(businessScopes({ ...stamp(), permissions })).toEqual([CLIENTS_VIEW]);
    expect(businessScopes({ ...stamp({ shouldChangePassword: true }), permissions })).toEqual([]);
  });

  it("AC-01 access tokens die with a version bump or a later password change", () => {
    const payload = { sub: "u", scopes: [], csrf: "c", ver: 1 };
    expect(accessTokenStillValid(stamp(), payload)).toBe(true);
    expect(accessTokenStillValid(stamp({ tokenVersion: 2 }), payload)).toBe(false);
    expect(accessTokenStillValid(stamp({ passwordChangedAt: CHANGED }), { ...payload, iat: BEFORE })).toBe(false);
    expect(accessTokenStillValid(stamp({ passwordChangedAt: CHANGED }), payload)).toBe(false);
    expect(accessTokenStillValid(stamp({ passwordChangedAt: CHANGED }), { ...payload, iat: AFTER })).toBe(true);
  });

  it("AC-01 refresh tokens issued before a password change are rejected", () => {
    expect(refreshIssuedAfterPasswordChange(stamp(), undefined)).toBe(true);
    expect(refreshIssuedAfterPasswordChange(stamp({ passwordChangedAt: CHANGED }), BEFORE)).toBe(false);
    expect(refreshIssuedAfterPasswordChange(stamp({ passwordChangedAt: CHANGED }), undefined)).toBe(false);
    expect(refreshIssuedAfterPasswordChange(stamp({ passwordChangedAt: CHANGED }), AFTER)).toBe(true);
  });

  it("AC-01 path checks ignore query strings and fragments", () => {
    expect(isMcpTransport("/api/v1/mcp")).toBe(true);
    expect(isMcpTransport("/api/v1/clients?next=/mcp")).toBe(false);
    expect(isMcpTransport("/api/v1/clients#mcp")).toBe(false);
    expect(isMcpTransport("/api/v1/mcp/messages?x=1")).toBe(true);
    expect(isMcpTransport("/api/v1/clients/mcp")).toBe(false);
    expect(isMcpTransport("/api/v1/x/mcp/y")).toBe(false);
    expect(isMcpTransport("/api/v1/mcpx")).toBe(false);
    expect([MCP_PATH, MCP_RESOURCE]).toEqual(["/api/v1/mcp", "http://127.0.0.1/api/v1/mcp"]);
    expect(isMcpTransport(`${MCP_PATH}/${MCP_ROUTE}`)).toBe(true);
    expect(isMcpTransport("/mcp")).toBe(false);
    expect(isMcpTransport("/api/v2/mcp")).toBe(false);
    expect(restrictedSessionAllows("/api/v1/auth/me")).toBe(true);
    expect(restrictedSessionAllows("/api/v1/clients?x=/auth/me")).toBe(false);
    expect(restrictedSessionAllows("/api/v1/auth/mfa/enroll")).toBe(true);
    expect(restrictedSessionAllows("/api/v1/auth/mfa/confirm")).toBe(true);
    expect(isAdminPermissionCode(AUDIT_VIEW)).toBe(true);
    expect(isAdminPermissionCode("usuarios:editar")).toBe(true);
    expect(isAdminPermissionCode("permisos:gestionar")).toBe(true);
    expect(isAdminPermissionCode(CLIENTS_VIEW)).toBe(false);
    expect(businessScopes({ ...stamp({ shouldEnrollTotp: true }), permissions: [{ permission: { code: AUDIT_VIEW } }] })).toEqual([]);
  });

  it("detects administrative roles across auditoria, usuarios, and permisos prefixes", () => {
    expect(isAdminPermissionCode("usuarios:editar")).toBe(true);
    expect(isAdminPermissionCode("permisos:asignar")).toBe(true);
    expect(isAdminPermissionCode("auditoria")).toBe(true);
    expect(isAdminPermissionCode("proyectos:ver")).toBe(false);
  });
});
