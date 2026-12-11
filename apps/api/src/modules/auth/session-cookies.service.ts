import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { configString } from "../../config/read.js";
import { readCookie } from "../../http.js";

export interface SessionCookieNames {
  readonly access: string;
  readonly refresh: string;
  readonly csrf: string;
}

/** Plain names for local http development (browsers refuse prefixed cookies without Secure). */
export const PLAIN_COOKIE_NAMES: SessionCookieNames = { access: "access_token", refresh: "refresh_token", csrf: "csrf_token" };

/**
 * Secure deployments: `__Host-` pins access and CSRF cookies to this exact host and path `/`
 * (no subdomain can plant them); the refresh cookie keeps its `/api/v1/auth` path, so it uses `__Secure-`.
 */
export const SECURE_COOKIE_NAMES: SessionCookieNames = {
  access: "__Host-access_token",
  refresh: "__Secure-refresh_token",
  csrf: "__Host-csrf_token",
};

export function cookieNamesFor(isSecure: boolean): SessionCookieNames {
  return isSecure ? SECURE_COOKIE_NAMES : PLAIN_COOKIE_NAMES;
}

export function isSecureDeployment(config: ConfigService): boolean {
  return configString(config, "NODE_ENV") === "production";
}

/** One place that knows the session cookie names for this deployment. Only the active names are read. */
@Injectable()
export class SessionCookies {
  readonly isSecure: boolean;
  readonly names: SessionCookieNames;

  constructor(config: ConfigService) {
    this.isSecure = isSecureDeployment(config);
    this.names = cookieNamesFor(this.isSecure);
  }

  read(request: object, kind: keyof SessionCookieNames): string | undefined {
    return readCookie(request, this.names[kind]);
  }
}
