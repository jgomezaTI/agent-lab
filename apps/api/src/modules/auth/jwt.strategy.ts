import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PassportStrategy } from "@nestjs/passport";
import type { Request } from "express";
import { ExtractJwt, Strategy } from "passport-jwt";
import { configString } from "../../config/read.js";
import { readCookie } from "../../http.js";
import type { AccessPayload } from "./jwt-auth.guard.js";
import { cookieNamesFor, isSecureDeployment } from "./session-cookies.service.js";

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService) {
    const accessCookie = cookieNamesFor(isSecureDeployment(config)).access;
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        (request: Request): string | null => {
          return readCookie(request, accessCookie) ?? null;
        },
      ]),
      ignoreExpiration: false,
      secretOrKey: configString(config, "JWT_ACCESS_SECRET"),
    });
  }

  validate(payload: AccessPayload): AccessPayload {
    const next: AccessPayload = {
      sub: payload.sub,
      scopes: payload.scopes,
      csrf: payload.csrf,
      ver: payload.ver,
    };
    if (typeof payload.iat === "number") {
      next.iat = payload.iat;
    }
    return next;
  }
}
