import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/index.js";
import { AuthzModule } from "../authz/index.js";
import { AuditLogController } from "./audit-log.controller.js";
import { AuditLogService } from "./audit-log.service.js";

@Module({
  imports: [AuditModule, AuthzModule],
  controllers: [AuditLogController],
  providers: [AuditLogService],
})
export class AuditLogModule {
  readonly label = "audit-log";
}
