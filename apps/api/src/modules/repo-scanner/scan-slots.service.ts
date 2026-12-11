import { HttpException, HttpStatus, Inject, Injectable } from "@nestjs/common";
import { SCAN_CONCURRENCY } from "./repo-scanner.token.js";

/**
 * Caps concurrent scans. A scan beyond the cap answers 429 `scan_busy` instead of queueing, so a
 * burst of scans cannot pile up git processes or temporary clones.
 */
@Injectable()
export class ScanSlots {
  private running = 0;

  constructor(@Inject(SCAN_CONCURRENCY) private readonly limit: number) {}

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.running >= this.limit) throw new HttpException({ reason: "scan_busy" }, HttpStatus.TOO_MANY_REQUESTS);
    this.running += 1;
    try {
      return await work();
    } finally {
      this.running -= 1;
    }
  }
}
