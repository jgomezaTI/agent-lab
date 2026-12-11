import { startKnowledgeServer } from "./app.js";
import { configFromProcess, ConfigError } from "./config.js";
import { CorpusError } from "./corpus/loader.js";

/** Boot failures print one JSON line with variable names only (never values) and exit non-zero. */
function bootFailure(error: unknown): string {
  if (error instanceof ConfigError) return JSON.stringify({ event: "boot_failed", reason: "invalid_configuration", variables: error.names });
  if (error instanceof CorpusError) return JSON.stringify({ event: "boot_failed", reason: "corpus_unreadable", variables: ["CORPUS_DIR"] });
  return JSON.stringify({ event: "boot_failed", reason: "unexpected" });
}

async function main(): Promise<void> {
  const running = await startKnowledgeServer(configFromProcess());
  const stop = (): void => {
    void running.close();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

main().catch((error: unknown) => {
  process.stderr.write(`${bootFailure(error)}\n`);
  process.exitCode = 1;
});
