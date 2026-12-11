import { Inject, Injectable } from "@nestjs/common";
import { FACTORY_CONCURRENCY } from "./factory-slots.token.js";

/**
 * FIFO semaphore for factory jobs. Unlike the scanner's 429, a job beyond the cap waits for a slot:
 * generation is event-driven and publish is an approved, audited action, so neither is dropped.
 */
@Injectable()
export class FactorySlots {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(@Inject(FACTORY_CONCURRENCY) private readonly limit: number) {}

  /** Jobs currently holding a slot. */
  get active(): number {
    return this.running;
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.running < this.limit) this.running += 1;
    else await new Promise<void>((resolve) => this.waiting.push(resolve));
    try {
      return await work();
    } finally {
      const next = this.waiting.shift();
      if (next === undefined) this.running -= 1;
      else next();
    }
  }
}
