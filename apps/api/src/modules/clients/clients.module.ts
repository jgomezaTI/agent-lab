import { Module } from "@nestjs/common";
import { AuthzModule } from "../authz/index.js";
import { PlatformModule } from "../platform/index.js";
import { PrismaModule } from "../prisma/index.js";
import { VaultModule } from "../vault/index.js";
import { ClientsController } from "./clients.controller.js";
import { CustomerMcpSecretBindings } from "./customer-mcp-bindings.service.js";
import { CustomersRepository } from "./customers.repository.js";
import { CustomersService } from "./customers.service.js";
import { ProductsController } from "./products.controller.js";
import { ProductsRepository } from "./products.repository.js";
import { ProductsService } from "./products.service.js";
import { RepositoriesController } from "./repositories.controller.js";
import { RepositoriesRepository } from "./repositories.repository.js";
import { RepositoriesService } from "./repositories.service.js";

@Module({
  imports: [PrismaModule, PlatformModule, AuthzModule, VaultModule],
  controllers: [ClientsController, ProductsController, RepositoriesController],
  providers: [
    CustomersRepository,
    CustomerMcpSecretBindings,
    CustomersService,
    ProductsRepository,
    ProductsService,
    RepositoriesRepository,
    RepositoriesService,
  ],
  exports: [CustomersService, ProductsService, RepositoriesService],
})
export class ClientsModule {
  readonly label = "clients";
}
