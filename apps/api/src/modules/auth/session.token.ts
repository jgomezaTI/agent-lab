import { MCP_PATH } from "../../http/routes.js";

const MILLISECONDS_PER_SECOND = 1000;

export interface AccessPayload {
  sub: string;
  scopes: string[];
  csrf: string;
  ver: number;
  iat?: number;
  exp?: number;
}

export interface SessionStamp {
  tokenVersion: number;
  passwordChangedAt: Date | null;
  shouldChangePassword: boolean;
  hasTotpEnabled?: boolean;
  shouldEnrollTotp?: boolean;
}

/** Administrative permission scopes that require TOTP MFA per .specify/memory/security-guidelines.md. */
export function isAdminPermissionCode(code: string): boolean {
  return code === "auditoria" || code.startsWith("auditoria:") || code.startsWith("usuarios:") || code.startsWith("permisos:");
}

export function hasAdminPermissions(permissions: readonly { permission: { code: string } }[]): boolean {
  return permissions.some((row) => isAdminPermissionCode(row.permission.code));
}

export function businessScopes(
  user: SessionStamp & { permissions: { permission: { code: string } }[] },
): string[] {
  if (user.shouldChangePassword || user.shouldEnrollTotp === true) {
    return [];
  }
  return user.permissions.map((row) => row.permission.code);
}

/** Reject tokens from before a password change or an older token version. */
export function accessTokenStillValid(user: SessionStamp, payload: AccessPayload): boolean {
  if (payload.ver !== user.tokenVersion) {
    return false;
  }
  if (user.passwordChangedAt !== null) {
    const issuedMs = typeof payload.iat === "number" ? payload.iat * MILLISECONDS_PER_SECOND : 0;
    if (issuedMs <= user.passwordChangedAt.getTime()) {
      return false;
    }
  }
  return true;
}

/** Path only. A query or fragment that mentions a bypass must not count. */
function requestPath(url: string): string {
  const withoutHash = url.split("#")[0] ?? "";
  return withoutHash.split("?")[0] ?? "";
}

/** Exact prefix match: MCP_PATH (`/api/v1/mcp`) and its sub-paths only, never a segment named `mcp` elsewhere. */
export function isMcpTransport(url: string): boolean {
  const path = requestPath(url);
  return path === MCP_PATH || path.startsWith(`${MCP_PATH}/`);
}

export function restrictedSessionAllows(url: string): boolean {
  return /\/auth\/(?:me|logout|password|mfa\/enroll|mfa\/confirm)\/?$/.test(requestPath(url));
}

/** Refresh tokens carry `iat`, not the access-token version claim. */
export function refreshIssuedAfterPasswordChange(
  user: SessionStamp,
  issuedAtSeconds: number | undefined,
): boolean {
  if (user.passwordChangedAt === null) {
    return true;
  }
  const issuedMs = typeof issuedAtSeconds === "number" ? issuedAtSeconds * MILLISECONDS_PER_SECOND : 0;
  return issuedMs > user.passwordChangedAt.getTime();
}
