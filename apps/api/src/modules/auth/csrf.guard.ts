import { timingSafeEqual } from "node:crypto";
import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { configString } from "../../config/read.js";
import { IS_PUBLIC, SKIP_CSRF } from "./auth.decorators.js";
import type { AccessPayload } from "./jwt-auth.guard.js";
import { SessionCookies } from "./session-cookies.service.js";
import { isMcpTransport } from "./session.token.js";

const SAFE_METHODS: readonly string[] = ["GET", "HEAD", "OPTIONS"];

/** Constant-time comparison; different lengths are a mismatch without leaking where they differ. */
export function sameToken(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Origin of a browser write must be this host or a configured CORS origin; absent headers are non-browser clients. */
export function originAllowed(request: Request, allowed: readonly string[]): boolean {
  if (request.header("sec-fetch-site") === "cross-site") return false;
  const origin = request.header("origin");
  if (origin === undefined) return true;
  if (allowed.includes(origin)) return true;
  if (!URL.canParse(origin)) return false;
  return new URL(origin).host === request.header("host");
}

@Injectable()
export class CsrfGuard implements CanActivate {
  private readonly allowedOrigins: readonly string[];

  constructor(
    private readonly reflector: Reflector,
    private readonly cookies: SessionCookies,
    config: ConfigService,
  ) {
    this.allowedOrigins = configString(config, "CORS_ORIGIN")
      .split(",")
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0);
  }

  canActivate(context: ExecutionContext): boolean {
    if (context.getType<string>() !== "http") return true;
    const request = context.switchToHttp().getRequest<Request & { user?: AccessPayload }>();
    if (SAFE_METHODS.includes(request.method) || isMcpTransport(request.originalUrl)) return true;
    if (!originAllowed(request, this.allowedOrigins)) throw new ForbiddenException({ reason: "origin" });
    if (this.skipsToken(context)) return true;
    if (!this.tokensMatch(request)) throw new ForbiddenException({ reason: "csrf" });
    return true;
  }

  /** `@Public()`/`@SkipCsrf()` skip the token check only; the Origin check above still applies (login included). */
  private skipsToken(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    const isSkipped = this.reflector.getAllAndOverride<boolean>(SKIP_CSRF, targets);
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets);
    return isSkipped || isPublic;
  }

  private tokensMatch(request: Request & { user?: AccessPayload }): boolean {
    const cookie = this.cookies.read(request, "csrf");
    const header = request.header("x-csrf-token");
    const issued = request.user?.csrf;
    if (typeof cookie !== "string" || cookie.length === 0) return false;
    if (typeof header !== "string" || typeof issued !== "string") return false;
    return sameToken(cookie, header) && sameToken(cookie, issued);
  }
}
