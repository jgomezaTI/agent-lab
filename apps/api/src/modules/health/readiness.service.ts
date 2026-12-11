import { HttpStatus, Injectable } from "@nestjs/common";
import { VaultService } from "../vault/index.js";
import { HealthRepository } from "./health.repository.js";

/** Each readiness check gets at most this long (FR-007). */
export const READINESS_TIMEOUT_MS = 3000;

export type CheckState = "up" | "down";

export interface ReadinessReport {
  readonly status: "ready" | "unavailable";
  readonly checks: { readonly database: CheckState; readonly vault: CheckState };
}

/** 200 when every check is up, 503 otherwise. */
export function httpStatusOf(report: ReadinessReport): HttpStatus {
  return report.status === "ready" ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE;
}

/** Resolves "down" on a rejection, a false answer or the timeout; the timer is always cleared. */
export async function bounded(probe: () => Promise<boolean>, timeoutMs: number): Promise<CheckState> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      resolve(false);
    }, timeoutMs);
    timer.unref();
  });
  try {
    const isUp = await Promise.race([probe().catch(() => false), timeout]);
    return isUp ? "up" : "down";
  } finally {
    clearTimeout(timer);
  }
}

/** Database + secret store reachability. Never returns error text. */
@Injectable()
export class ReadinessService {
  constructor(
    private readonly health: HealthRepository,
    private readonly vault: VaultService,
  ) {}

  async check(): Promise<ReadinessReport> {
    const [database, vault] = await Promise.all([
      bounded(() => this.health.ping(), READINESS_TIMEOUT_MS),
      bounded(() => this.vault.ping(), READINESS_TIMEOUT_MS),
    ]);
    const isReady = database === "up" && vault === "up";
    return { status: isReady ? "ready" : "unavailable", checks: { database, vault } };
  }
}
