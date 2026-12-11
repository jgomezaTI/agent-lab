import { createParamDecorator, type ExecutionContext, UnauthorizedException } from "@nestjs/common";
import type { TenantContext } from "./tenant-access.service.js";

export const TENANT_REQUEST_KEY = "tenant";

/** Injects the TenantContext built by TenantInterceptor. Missing context means no session. */
export const CurrentTenant = createParamDecorator((_data: unknown, context: ExecutionContext): TenantContext => {
  const request = context.switchToHttp().getRequest<Record<string, unknown>>();
  const tenant = request[TENANT_REQUEST_KEY];
  if (typeof tenant !== "object" || tenant === null) throw new UnauthorizedException({ reason: "unauthenticated" });
  return tenant as TenantContext;
});
