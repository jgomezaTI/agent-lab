import { Injectable } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client.js";
import { PrismaService } from "../prisma/index.js";
import type { SealedSecret } from "./vault.token.js";

export interface SecretRow {
  id: string;
  customerId: string;
  name: string;
  providerType: string;
  secretKeyPath: string;
  allowedHost: string | null;
  version: number;
  status: string;
  lastRotatedAt: Date | null;
  createdAt: Date;
  deletedAt: Date | null;
  /** Owner liveness: a soft-deleted customer's secrets cannot be used, bound, rotated or listed. */
  customer: { deletedAt: Date | null; slug: string };
}

const SECRET_SELECT = {
  id: true,
  customerId: true,
  name: true,
  providerType: true,
  secretKeyPath: true,
  allowedHost: true,
  version: true,
  status: true,
  lastRotatedAt: true,
  createdAt: true,
  deletedAt: true,
  customer: { select: { deletedAt: true, slug: true } },
} as const;

/** Final location of a new secret plus the local ciphertext (null for the AWS stores). */
export interface StoredSecret {
  readonly secretKeyPath: string;
  readonly sealed: SealedSecret | null;
}

/** The AWS write of a new secret runs inside this transaction (SDK: 2 attempts x 5 s). */
const STORE_TRANSACTION = { maxWait: 5000, timeout: 15_000 } as const;

export type RotateLockedResult =
  | { readonly kind: "rotated"; readonly row: SecretRow }
  | { readonly kind: "blocked"; readonly reason: string };

export type RevokeUnboundResult =
  | { readonly kind: "revoked"; readonly row: SecretRow }
  | { readonly kind: "bound"; readonly reason: string };

export interface NewSecret {
  id: string;
  customerId: string;
  name: string;
  providerType: string;
  secretKeyPath: string;
  allowedHost: string | null;
}

function versionData(sealed: SealedSecret): { ciphertext: Uint8Array<ArrayBuffer>; iv: Uint8Array<ArrayBuffer>; authTag: Uint8Array<ArrayBuffer> } {
  return {
    ciphertext: Uint8Array.from(sealed.ciphertext),
    iv: Uint8Array.from(sealed.iv),
    authTag: Uint8Array.from(sealed.authTag),
  };
}

@Injectable()
export class VaultRepository {
  constructor(private readonly prisma: PrismaService) {}

  async page(args: {
    where: unknown;
    skip: number;
    take: number;
    orderBy: Record<string, "asc" | "desc">;
  }): Promise<{ rows: SecretRow[]; total: number }> {
    const where = args.where as Prisma.SecretReferenceWhereInput;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.secretReference.findMany({
        where,
        select: SECRET_SELECT,
        skip: args.skip,
        take: args.take,
        orderBy: args.orderBy,
      }),
      this.prisma.secretReference.count({ where }),
    ]);
    return { rows, total };
  }

  findById(id: string): Promise<SecretRow | null> {
    return this.prisma.secretReference.findUnique({ where: { id }, select: SECRET_SELECT });
  }

  /** Newest active reference of one provider for a live customer (used for platform credentials such as LiteLLM). */
  findActiveByProvider(customerId: string, providerType: string): Promise<SecretRow | null> {
    return this.prisma.secretReference.findFirst({
      where: { customerId, providerType, status: "active", deletedAt: null, customer: { deletedAt: null } },
      orderBy: { createdAt: "desc" },
      select: SECRET_SELECT,
    });
  }

  /**
   * Reads the reference under a share lock so a concurrent revoke waits for the binding
   * transaction (the request transaction opened by the audit interceptor) to finish.
   */
  async findForBinding(id: string): Promise<SecretRow | null> {
    await this.prisma.$queryRaw`SELECT id FROM secret_references WHERE id = ${id} FOR SHARE`;
    return this.findById(id);
  }

  /**
   * Reference + version 1 in one transaction. `persist` sees the draft row (with the live customer) and
   * returns the final location and, for the local backend only, the ciphertext of version 1.
   */
  create(secret: NewSecret, persist: (draft: SecretRow) => Promise<StoredSecret>): Promise<SecretRow> {
    return this.prisma.$transaction(async (tx) => {
      const draft = await tx.secretReference.create({ data: { ...secret, version: 1 }, select: SECRET_SELECT });
      const stored = await persist(draft);
      if (stored.sealed !== null) {
        await tx.secretVersion.create({ data: { id: `${secret.id}-v1`, secretRefId: secret.id, version: 1, ...versionData(stored.sealed) } });
      }
      return tx.secretReference.update({ where: { id: secret.id }, data: { secretKeyPath: stored.secretKeyPath }, select: SECRET_SELECT });
    }, STORE_TRANSACTION);
  }

  /**
   * N-2 / R3-1: locks the reference row FOR UPDATE (conflicting with the FOR SHARE taken by an
   * in-flight provisioning job insert), re-evaluates the rotation block under that lock, and only then
   * writes the new version. The secret store write runs inside the lock so a blocked rotation writes nothing.
   */
  rotate(
    args: { id: string; nextVersion: number; rotatedAt: Date },
    persist: () => Promise<SealedSecret | null>,
    findRotationBlockReason: (id: string) => Promise<string | null>,
  ): Promise<RotateLockedResult> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM secret_references WHERE id = ${args.id} FOR UPDATE`;
      const reason = await findRotationBlockReason(args.id);
      if (reason !== null) return { kind: "blocked", reason };
      const sealed = await persist();
      if (sealed !== null) {
        await tx.secretVersion.create({
          data: { id: `${args.id}-v${String(args.nextVersion)}`, secretRefId: args.id, version: args.nextVersion, ...versionData(sealed) },
        });
      }
      const row = await tx.secretReference.update({
        where: { id: args.id },
        data: { version: args.nextVersion, lastRotatedAt: args.rotatedAt },
        select: SECRET_SELECT,
      });
      return { kind: "rotated", row };
    }, STORE_TRANSACTION);
  }

  async latestVersion(secretRefId: string, version: number): Promise<SealedSecret | null> {
    return this.prisma.secretVersion.findUnique({
      where: { secretRefId_version: { secretRefId, version } },
      select: { ciphertext: true, iv: true, authTag: true },
    });
  }

  /**
   * Locks the reference row, re-checks that no live repository (nor any other registered binding,
   * such as a Jira connection or Customer MCP config) uses it, then revokes.
   */
  revokeUnbound(
    id: string,
    mark: { deletedAt: Date; deletedBy: string },
    findExternalReason: (id: string) => Promise<string | null>,
  ): Promise<RevokeUnboundResult> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM secret_references WHERE id = ${id} FOR UPDATE`;
      const counted = await tx.secretReference.findUnique({
        where: { id },
        select: { _count: { select: { repositories: { where: { deletedAt: null } } } } },
      });
      if ((counted?._count.repositories ?? 0) > 0) return { kind: "bound", reason: "bound_to_repository" };
      const externalReason = await findExternalReason(id);
      if (externalReason !== null) return { kind: "bound", reason: externalReason };
      const row = await tx.secretReference.update({ where: { id }, data: { status: "revoked", ...mark }, select: SECRET_SELECT });
      return { kind: "revoked", row };
    });
  }
}
