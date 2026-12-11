/** Maximum factory jobs at once (generation or publish: each holds a clone, git children and a type check). */
export const FACTORY_CONCURRENCY = Symbol("FACTORY_CONCURRENCY");
export const DEFAULT_FACTORY_CONCURRENCY = 2;
/**
 * The boot sweep only fails in-flight rows untouched for this long (longer than any job: clone 60 s,
 * LLM, type check 60 s, push 60 s), so a restart never fails work another API instance is running.
 */
export const STALE_JOB_MS = 900_000;
/** Jobs allowed to wait for a slot; past it a new job is refused (`factory_busy`) instead of piling up in memory. */
export const FACTORY_MAX_QUEUED = Symbol("FACTORY_MAX_QUEUED");
export const DEFAULT_FACTORY_MAX_QUEUED = 50;
/** How often every instance looks for stale in-flight rows (the boot sweep runs once, this one keeps going). */
export const STALE_SWEEP_INTERVAL_MS = 300_000;

/** The slot queue is full. Retryable: nothing ran. */
export class FactoryBusyError extends Error {
  readonly code = "factory_busy";

  constructor() {
    super("factory_busy");
    this.name = "FactoryBusyError";
  }
}
