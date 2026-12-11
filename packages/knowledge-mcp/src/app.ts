import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createAuditLogger, type AuditLogger } from "./audit.js";
import type { KnowledgeConfig } from "./config.js";
import { buildKnowledgeBase, loadCorpus, type CorpusFileSystem, type KnowledgeBase } from "./knowledge.js";
import { createHttpServer } from "./server.js";
import { knowledgeTools } from "./tools/registry.js";
import type { KnowledgeTool } from "./tool-contract.js";

export interface RunningKnowledgeServer {
  readonly server: Server;
  readonly port: number;
  readonly kb: KnowledgeBase;
  close(): Promise<void>;
}

export interface StartOptions {
  readonly audit?: AuditLogger;
  readonly fs?: CorpusFileSystem;
  readonly now?: () => Date;
  readonly host?: string;
  readonly tools?: readonly KnowledgeTool[];
}

/** Boot: index the corpus once, then listen. The HTTP layer never receives the file system. */
export async function startKnowledgeServer(config: KnowledgeConfig, options: StartOptions = {}): Promise<RunningKnowledgeServer> {
  const audit = options.audit ?? createAuditLogger({ clientId: config.clientId, level: config.logLevel });
  const clock = options.now ?? (() => new Date());
  const corpus = await loadCorpus({ corpusDir: config.corpusDir, clientId: config.clientId, now: clock(), ...(options.fs === undefined ? {} : { fs: options.fs }) });
  const kb = buildKnowledgeBase(config.clientId, corpus.documents);
  const { corpusVersionHash, documentCount, sectionCount, quarantinedDirectivesCount } = kb.stats;
  audit.info("corpus_indexed", { corpusVersionHash, documentCount, sectionCount, quarantinedDirectivesCount, ...corpus.skipped });
  const server = createHttpServer({ clientId: config.clientId, bearerToken: config.bearerToken, timeoutMs: config.timeoutMs, kb, logger: audit, tools: options.tools ?? knowledgeTools() });
  await new Promise<void>((resolve) => server.listen(config.port, options.host ?? "0.0.0.0", resolve));
  const port = (server.address() as AddressInfo).port;
  audit.info("server_listening", { port });
  return {
    server,
    port,
    kb,
    close: () => new Promise<void>((resolve) => { server.close(() => { resolve(); }); server.closeAllConnections(); }),
  };
}
