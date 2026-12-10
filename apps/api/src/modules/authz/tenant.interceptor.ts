import { Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from "@nestjs/common";
import type { Observable } from "rxjs";
import { TenantAccessService } from "./tenant-access.service.js";
import { TENANT_REQUEST_KEY } from "./tenant.decorators.js";

interface SessionRequest {
  id?: unknown;
  user?: { sub: string; scopes: string[] };
  [TENANT_REQUEST_KEY]?: unknown;
}

/** Loads the user's customer scopes once per authenticated HTTP request. */
@Injectable()
export class TenantInterceptor implements NestInterceptor {
  constructor(private readonly tenants: TenantAccessService) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (context.getType<string>() !== "http") return next.handle();
    const request = context.switchToHttp().getRequest<SessionRequest>();
    if (request.user !== undefined) {
      request[TENANT_REQUEST_KEY] = await this.tenants.contextFor(request.user, typeof request.id === "string" ? request.id : null);
    }
    return next.handle();
  }
}
