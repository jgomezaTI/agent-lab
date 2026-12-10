import { Controller, Delete, Get, Patch, Put, Query } from "@nestjs/common";
import { auditExportQuery, auditListQuery } from "@agentlab/contracts/audit";
import type { AuditExportQuery, AuditListQuery, AuditLogView } from "@agentlab/contracts/audit";
import type { Page } from "@agentlab/contracts/pagination";
import { zodPipe } from "../../http/zod.pipe.js";
import { Audit, NoAudit } from "../audit/index.js";
import { Authenticated, Can } from "../auth/index.js";
import { CurrentTenant } from "../authz/index.js";
import type { TenantContext } from "../authz/index.js";
import { AuditLogService } from "./audit-log.service.js";
import type { AuditExportFile } from "./audit-log.service.js";

@Controller("audit-logs")
export class AuditLogController {
  constructor(private readonly logs: AuditLogService) {}

  @Can("auditoria:ver")
  @Get()
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query(zodPipe(auditListQuery)) query: AuditListQuery,
  ): Promise<Page<AuditLogView>> {
    return this.logs.list(tenant, query);
  }

  @Can("auditoria:exportar")
  @Audit("audit.logs_exported", { entity: "AuditLog", fields: { format: "format", rowCount: "rowCount" } })
  @Get("export")
  export(
    @CurrentTenant() tenant: TenantContext,
    @Query(zodPipe(auditExportQuery)) query: AuditExportQuery,
  ): Promise<AuditExportFile> {
    return this.logs.export(tenant, query);
  }

  @Authenticated()
  @NoAudit("PUT always answers 405: the audit trail is append-only.")
  @Put(["", ":id"])
  replace(): never {
    return this.logs.rejectMutation();
  }

  @Authenticated()
  @NoAudit("PATCH always answers 405: the audit trail is append-only.")
  @Patch(["", ":id"])
  modify(): never {
    return this.logs.rejectMutation();
  }

  @Authenticated()
  @NoAudit("DELETE always answers 405: the audit trail is append-only.")
  @Delete(["", ":id"])
  remove(): never {
    return this.logs.rejectMutation();
  }
}
