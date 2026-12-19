import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import type { Request } from "express";
import { IS_PUBLIC } from "./auth.decorators.js";
import { SessionCookies } from "./session-cookies.service.js";
import { SessionLookup } from "./session.service.js";
import {
  type AccessPayload,
  accessTokenStillValid,
  isMcpTransport,
  restrictedSessionAllows,
} from "./session.token.js";

export type { AccessPayload };

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly sessions: SessionLookup,
    private readonly cookies: SessionCookies,
  ) {}

  canActivate(context: ExecutionContext): boolean | Promise<boolean> {
    if (context.getType<string>() !== "http") {
      return true;
    }
    const request = context.switchToHttp().getRequest<Request & { user?: AccessPayload }>();
    if (isMcpTransport(request.originalUrl)) {
      return true;
    }
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }
    const token = this.cookies.read(request, "access");
    if (token === undefined || token.length === 0) {
      throw new UnauthorizedException({ reason: "unauthenticated" });
    }
    let payload: AccessPayload;
    try {
      payload = this.jwt.verify<AccessPayload>(token);
    } catch {
      throw new UnauthorizedException({ reason: "unauthenticated" });
    }
    return this.acceptSession(request, payload);
  }

  private async acceptSession(
    request: Request & { user?: AccessPayload },
    payload: AccessPayload,
  ): Promise<boolean> {
    const user = await this.sessions.findStamp(payload.sub);
    if (user === null || !accessTokenStillValid(user, payload)) {
      throw new UnauthorizedException({ reason: "unauthenticated" });
    }
    if (user.shouldChangePassword && !restrictedSessionAllows(request.originalUrl)) {
      throw new ForbiddenException({ reason: "password_change_required" });
    }
    if (user.shouldEnrollTotp === true && !restrictedSessionAllows(request.originalUrl)) {
      throw new ForbiddenException({ reason: "mfa_enrollment_required" });
    }
    Object.assign(request, { user: payload });
    return true;
  }
}
