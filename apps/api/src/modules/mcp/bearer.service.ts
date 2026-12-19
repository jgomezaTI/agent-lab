import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import type { McpTokenVerifier } from "@nestjs/mcp";
import type { AuthInfo } from "@modelcontextprotocol/server";
import { SessionLookup, accessTokenStillValid, type AccessPayload } from "../auth/index.js";
import { MCP_RESOURCE, mcpResourceFor } from "../../http/routes.js";

function isSessionUsable(user: Awaited<ReturnType<SessionLookup["findStamp"]>>, payload: AccessPayload): boolean {
  if (user === null || user.shouldChangePassword || user.shouldEnrollTotp === true) return false;
  return accessTokenStillValid(user, payload);
}

@Injectable()
export class BearerVerifier implements McpTokenVerifier {
  constructor(
    private readonly jwt: JwtService,
    private readonly sessions: SessionLookup,
    private readonly config: ConfigService,
  ) {}

  async verifyAccessToken(token: string): Promise<AuthInfo | null> {
    try {
      const payload = this.jwt.verify<AccessPayload>(token);
      if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) {
        return null;
      }
      const user = await this.sessions.findStamp(payload.sub);
      if (!isSessionUsable(user, payload)) {
        return null;
      }
      const baseUrl = this.config.get<string>("MCP_RESOURCE_BASE_URL") ?? "";
      return {
        token,
        clientId: payload.sub,
        scopes: payload.scopes,
        expiresAt: payload.exp,
        resource: new URL(baseUrl === "" ? MCP_RESOURCE : mcpResourceFor(baseUrl)),
      };
    } catch (error: unknown) {
      if (error instanceof Error) return null;
      throw error;
    }
  }
}
