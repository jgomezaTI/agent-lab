import { Body, Controller, Get, Param, Post } from "@nestjs/common";
import { idParamSchema } from "@agentlab/contracts/clients";
import { scanRequestSchema, type ScanRequest, type ScanSnapshotView } from "@agentlab/contracts/scanner";
import { zodPipe } from "../../http/zod.pipe.js";
import { Audit } from "../audit/index.js";
import { Can } from "../auth/index.js";
import { CurrentTenant, type TenantContext } from "../authz/index.js";
import { RepoScannerService } from "./repo-scanner.service.js";

@Controller("repositories/:id/scans")
export class RepoScannerController {
  constructor(private readonly scanner: RepoScannerService) {}

  @Can("repositorios:escanear")
  @Audit("scanner.repository_scanned", {
    entity: "RepoScanSnapshot",
    fields: {
      repositoryId: "repositoryId",
      commitSha: "commitSha",
      scannedFileCount: "scannedFileCount",
      discoveredToolsCount: "discoveredToolsCount",
      status: "status",
    },
    resultField: "status",
    isTransactional: false,
  })
  @Post()
  scan(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(idParamSchema)) params: { id: string },
    @Body(zodPipe(scanRequestSchema)) body: ScanRequest,
  ): Promise<ScanSnapshotView> {
    return this.scanner.scan(tenant, params.id, body.ref);
  }

  @Can("repositorios:ver")
  @Get()
  list(
    @CurrentTenant() tenant: TenantContext,
    @Param(zodPipe(idParamSchema)) params: { id: string },
  ): Promise<ScanSnapshotView[]> {
    return this.scanner.list(tenant, params.id);
  }
}
