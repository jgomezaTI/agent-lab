import { AsyncLocalStorage } from "node:async_hooks";
import { Inject, Injectable, type OnModuleDestroy } from "@nestjs/common";
import { PRISMA_CLIENT, type AppPrismaClient, type AppTransaction } from "./prisma-client.token.js";

export type { AppTransaction };

export interface TransactionOptions {
  readonly maxWait?: number;
  readonly timeout?: number;
}

type Settled<T extends readonly unknown[]> = { -readonly [K in keyof T]: Awaited<T[K]> };

/**
 * Prisma access for repositories. Delegates resolve to the request transaction when one is
 * open (AsyncLocalStorage), so a mutation and its audit row commit or roll back together.
 */
@Injectable()
export class PrismaService implements OnModuleDestroy {
  private readonly scope = new AsyncLocalStorage<AppTransaction>();

  constructor(@Inject(PRISMA_CLIENT) private readonly client: AppPrismaClient) {}

  private get db(): AppTransaction {
    return this.scope.getStore() ?? this.client;
  }

  get user(): AppTransaction["user"] {
    return this.db.user;
  }
  get permission(): AppTransaction["permission"] {
    return this.db.permission;
  }
  get userPermission(): AppTransaction["userPermission"] {
    return this.db.userPermission;
  }
  get refreshToken(): AppTransaction["refreshToken"] {
    return this.db.refreshToken;
  }
  get userCustomerScope(): AppTransaction["userCustomerScope"] {
    return this.db.userCustomerScope;
  }
  get auditLog(): AppTransaction["auditLog"] {
    return this.db.auditLog;
  }
  get rateLimitBucket(): AppTransaction["rateLimitBucket"] {
    return this.db.rateLimitBucket;
  }
  get customer(): AppTransaction["customer"] {
    return this.db.customer;
  }
  get product(): AppTransaction["product"] {
    return this.db.product;
  }
  get repository(): AppTransaction["repository"] {
    return this.db.repository;
  }
  get secretReference(): AppTransaction["secretReference"] {
    return this.db.secretReference;
  }
  get changeProposal(): AppTransaction["changeProposal"] {
    return this.db.changeProposal;
  }
  get generatedFileArtifact(): AppTransaction["generatedFileArtifact"] {
    return this.db.generatedFileArtifact;
  }
  get approvalDecision(): AppTransaction["approvalDecision"] {
    return this.db.approvalDecision;
  }
  get secretVersion(): AppTransaction["secretVersion"] {
    return this.db.secretVersion;
  }
  get repoScanSnapshot(): AppTransaction["repoScanSnapshot"] {
    return this.db.repoScanSnapshot;
  }
  get mcpToolRecord(): AppTransaction["mcpToolRecord"] {
    return this.db.mcpToolRecord;
  }
  get jiraConnection(): AppTransaction["jiraConnection"] {
    return this.db.jiraConnection;
  }
  get jiraRoutingRule(): AppTransaction["jiraRoutingRule"] {
    return this.db.jiraRoutingRule;
  }
  get jiraWebhookDelivery(): AppTransaction["jiraWebhookDelivery"] {
    return this.db.jiraWebhookDelivery;
  }
  get knowledgeMcpServer(): AppTransaction["knowledgeMcpServer"] {
    return this.db.knowledgeMcpServer;
  }
  get mcpRepoProvisioningJob(): AppTransaction["mcpRepoProvisioningJob"] {
    return this.db.mcpRepoProvisioningJob;
  }
  get $executeRaw(): AppTransaction["$executeRaw"] {
    const db = this.db;
    return db.$executeRaw.bind(db);
  }
  get $queryRaw(): AppTransaction["$queryRaw"] {
    const db = this.db;
    return db.$queryRaw.bind(db);
  }

  /**
   * Runs `work` on the root client even inside a request transaction, so its writes commit on
   * their own and survive a later rollback (security writes such as revoking a token family).
   */
  $detached<R>(work: () => Promise<R>): Promise<R> {
    return this.scope.exit(work);
  }

  /** True inside a transaction opened by `$transaction(fn)`. */
  get inTransaction(): boolean {
    return this.scope.getStore() !== undefined;
  }

  /**
   * Array form: one batch (joins the open transaction when there is one).
   * Callback form: an interactive transaction; nested calls join the outer one.
   */
  $transaction<const T extends readonly unknown[]>(operations: T): Promise<Settled<T>>;
  $transaction<R>(work: (tx: AppTransaction) => Promise<R>, options?: TransactionOptions): Promise<R>;
  async $transaction(work: unknown, options?: TransactionOptions): Promise<unknown> {
    const open = this.scope.getStore();
    if (typeof work !== "function") {
      const operations = work as readonly unknown[];
      return open === undefined ? this.client.$transaction(operations as never) : Promise.all(operations);
    }
    const callback = work as (tx: AppTransaction) => Promise<unknown>;
    if (open !== undefined) return callback(open);
    return this.client.$transaction((tx) => this.scope.run(tx as AppTransaction, () => callback(tx as AppTransaction)), options);
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.$disconnect();
  }
}
