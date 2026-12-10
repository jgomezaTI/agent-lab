import { Module } from "@nestjs/common";
import { APP_FILTER, APP_INTERCEPTOR } from "@nestjs/core";
import { ProblemFilter } from "../../http/problem.filter.js";
import { AuditModule } from "../audit/index.js";
import { PrismaModule } from "../prisma/index.js";
import { AuthzRepository } from "./authz.repository.js";
import { TenantAccessService } from "./tenant-access.service.js";
import { TenantInterceptor } from "./tenant.interceptor.js";

@Module({
  imports: [PrismaModule, AuditModule],
  providers: [
    AuthzRepository,
    TenantAccessService,
    { provide: APP_INTERCEPTOR, useClass: TenantInterceptor },
    { provide: APP_FILTER, useClass: ProblemFilter },
  ],
  exports: [TenantAccessService],
})
export class AuthzModule {
  readonly label = "authz";
}
