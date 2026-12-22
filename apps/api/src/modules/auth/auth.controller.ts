import { Body, Controller, Get, Post, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import type { MfaEnrollResponse, SessionView } from "@agentlab/contracts/auth";
import { Audit } from "../audit/index.js";
import { CurrentTenant, type TenantContext } from "../authz/index.js";
import { SensitiveThrottle } from "../throttle/index.js";
import { AuthService } from "./auth.service.js";
import { Authenticated, Public } from "./auth.decorators.js";
import type { AccessPayload } from "./jwt-auth.guard.js";
import { SessionCookies } from "./session-cookies.service.js";

@Controller("auth")
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly cookies: SessionCookies,
  ) {}

  @Public()
  @Post("login")
  @SensitiveThrottle()
  @Audit("auth.login_succeeded", { onFailure: "auth.login_failed", entity: "Session", flags: { authMethod: "local" }, shouldRecordRequestMeta: true, isTransactional: false })
  login(
    @Body() body: unknown,
    @Req() request: Request & { id?: string },
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ csrfToken: string }> {
    const requestId = typeof request.id === "string" ? request.id : "unavailable";
    return this.auth.login(body, res, requestId);
  }

  @Public()
  @Post("refresh")
  @SensitiveThrottle()
  @Audit("auth.refresh", { entity: "Session", isTransactional: false })
  refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ csrfToken: string }> {
    return this.auth.refresh(this.cookies.read(request, "refresh"), res);
  }

  @Authenticated()
  @Post("logout")
  @SensitiveThrottle()
  @Audit("auth.logout", { entity: "Session", shouldRecordRequestMeta: true, isTransactional: false })
  logout(
    @Req() request: Request & { user?: AccessPayload },
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ csrfToken: string }> {
    return this.auth.logout(request.user?.sub ?? "", res);
  }

  @Authenticated()
  @Post("mfa/enroll")
  @SensitiveThrottle()
  @Audit("auth.mfa_enrolled", { entity: "Session", shouldRecordRequestMeta: true, isTransactional: false })
  enrollMfa(@Req() request: Request & { user?: AccessPayload }): Promise<MfaEnrollResponse> {
    return this.auth.enrollTotp(request.user?.sub ?? "");
  }

  @Authenticated()
  @Post("mfa/confirm")
  @SensitiveThrottle()
  @Audit("auth.mfa_enabled", { entity: "Session", shouldRecordRequestMeta: true, isTransactional: false })
  confirmMfa(
    @Req() request: Request & { user?: AccessPayload },
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ csrfToken: string }> {
    return this.auth.confirmTotp(request.user?.sub ?? "", body, res);
  }

  @Authenticated()
  @Get("me")
  @SensitiveThrottle()
  me(@CurrentTenant() tenant: TenantContext): Promise<SessionView> {
    return this.auth.describe(tenant);
  }
}
