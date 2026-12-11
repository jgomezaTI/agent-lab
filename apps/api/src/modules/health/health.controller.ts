import { Controller, Get, Res, VERSION_NEUTRAL } from "@nestjs/common";
import type { Response } from "express";
import { Public } from "../auth/index.js";
import { UnthrottledProbe } from "../throttle/index.js";
import { httpStatusOf, ReadinessService, type ReadinessReport } from "./readiness.service.js";

@UnthrottledProbe()
@Controller("health")
export class HealthController {
  @Public()
  @Get()
  health(): { isOk: true } {
    return { isOk: true };
  }
}

/** Container probes at the root (`/healthz`, `/readyz`), public by design: they carry no data. */
@UnthrottledProbe()
@Controller({ version: VERSION_NEUTRAL })
export class ProbesController {
  constructor(private readonly readiness: ReadinessService) {}

  /** Liveness: no database, Jira, GitHub or AWS call (FR-007). */
  @Public()
  @Get("healthz")
  liveness(): { status: "ok" } {
    return { status: "ok" };
  }

  /** Readiness: 503 with per-check state when PostgreSQL or the secret store is down. */
  @Public()
  @Get("readyz")
  async readinessCheck(@Res({ passthrough: true }) response: Response): Promise<ReadinessReport> {
    const report = await this.readiness.check();
    response.status(httpStatusOf(report));
    return report;
  }
}
