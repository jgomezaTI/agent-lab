import { Module } from "@nestjs/common";
import { McpModule } from "@nestjs/mcp";
import { API_VERSION } from "@agentlab/contracts";
import { MCP_RESOURCE, MCP_ROUTE } from "../../http/routes.js";
import { AuthModule, Public, SkipCsrf } from "../auth/index.js";
import { BearerVerifier } from "./bearer.service.js";

@Module({
  imports: [
    AuthModule,
    McpModule.forRoot({
      name: "agentlab",
      version: API_VERSION,
      path: MCP_ROUTE,
      decorators: [Public(), SkipCsrf()],
      imports: [AuthModule],
      auth: {
        verifier: BearerVerifier,
        resource: MCP_RESOURCE,
        authorizationServers: ["http://127.0.0.1"],
        scopesSupported: [],
      },
    }),
  ],
})
export class ApiMcpModule {
  readonly label = "mcp";
}
