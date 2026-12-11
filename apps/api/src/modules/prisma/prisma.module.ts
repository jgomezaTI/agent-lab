import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { configString } from "../../config/read.js";
import { createAppClient, PRISMA_CLIENT } from "./prisma-client.token.js";
import { PrismaService } from "./prisma.service.js";
import { UnitOfWork } from "./unit-of-work.service.js";

@Module({
  providers: [
    { provide: PRISMA_CLIENT, inject: [ConfigService], useFactory: (config: ConfigService) => createAppClient(configString(config, "DATABASE_URL")) },
    PrismaService,
    UnitOfWork,
  ],
  exports: [PrismaService, UnitOfWork],
})
export class PrismaModule {
  readonly label = "prisma";
}
