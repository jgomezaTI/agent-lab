/** Maximum factory jobs at once (generation or publish: each holds a clone, git children and a type check). */
export const FACTORY_CONCURRENCY = Symbol("FACTORY_CONCURRENCY");
export const DEFAULT_FACTORY_CONCURRENCY = 2;
/**
 * The boot sweep only fails in-flight rows untouched for this long (longer than any job: clone 60 s,
 * LLM, type check 60 s, push 60 s), so a restart never fails work another API instance is running.
 */
export const STALE_JOB_MS = 900_000;
