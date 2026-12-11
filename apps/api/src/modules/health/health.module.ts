import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/index.js";
import { VaultModule } from "../vault/index.js";
import { HealthController, ProbesController } from "./health.controller.js";
import { HealthRepository } from "./health.repository.js";
import { ReadinessService } from "./readiness.service.js";

@Module({
  imports: [PrismaModule, VaultModule],
  controllers: [HealthController, ProbesController],
  providers: [HealthRepository, ReadinessService],
})
export class HealthModule {
  readonly label = "health";
}
