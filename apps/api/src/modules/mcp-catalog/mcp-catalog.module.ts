import { Module } from "@nestjs/common";
import { AuthzModule } from "../authz/index.js";
import { ClientsModule } from "../clients/index.js";
import { PlatformModule } from "../platform/index.js";
import { PrismaModule } from "../prisma/index.js";
import { McpCatalogController } from "./mcp-catalog.controller.js";
import { McpCatalogRepository } from "./mcp-catalog.repository.js";
import { McpCatalogService } from "./mcp-catalog.service.js";

@Module({
  imports: [PrismaModule, PlatformModule, AuthzModule, ClientsModule],
  controllers: [McpCatalogController],
  providers: [McpCatalogRepository, McpCatalogService],
  exports: [McpCatalogService],
})
export class McpCatalogModule {
  readonly label = "mcp-catalog";
}
