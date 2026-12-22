import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { McpModule } from "@nestjs/mcp";
import { API_VERSION } from "@agentlab/contracts";
import { MCP_RESOURCE, MCP_ROUTE, mcpResourceFor } from "../../http/routes.js";
import { AuthModule, Public, SessionLookup, SkipCsrf } from "../auth/index.js";
import { BearerVerifier } from "./bearer.service.js";

@Module({
  imports: [
    AuthModule,
    McpModule.forRootAsync({
      path: MCP_ROUTE,
      decorators: [Public(), SkipCsrf()],
      imports: [AuthModule],
      inject: [JwtService, SessionLookup, ConfigService],
      useFactory: (jwt: JwtService, sessions: SessionLookup, config: ConfigService) => {
        const baseUrl = (config.get<string>("MCP_RESOURCE_BASE_URL") ?? "").trim().replace(/\/+$/, "");
        const authServer = baseUrl === "" ? "http://127.0.0.1" : baseUrl;
        const resource = baseUrl === "" ? MCP_RESOURCE : mcpResourceFor(baseUrl);
        return {
          name: "agentlab",
          version: API_VERSION,
          auth: {
            verifier: new BearerVerifier(jwt, sessions, config),
            resource,
            authorizationServers: [authServer],
            scopesSupported: [],
          },
        };
      },
    }),
  ],
})
export class ApiMcpModule {
  readonly label = "mcp";
}
