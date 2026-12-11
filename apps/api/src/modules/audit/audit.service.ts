import { Injectable } from "@nestjs/common";
import { AUDIT_EXPORT_MAX_ROWS, AUDIT_RESULTS, requireAuditEventKey, type AuditLogView, type AuditResult } from "@agentlab/contracts/audit";
import { AuditRepository, type AuditStoredRow } from "./audit.repository.js";

export type { AuditResult };

export interface AuditWrite {
  eventKey: string;
  result: AuditResult;
  actorId: string;
  subjectId: string | null;
  customerId?: string | null;
  entityType?: string;
  correlationId?: string | null;
  metadata?: Readonly<Record<string, string>>;
}

const SECRET_KEY = /password|passwd|secret|token|hash|authorization|cookie|ciphertext|plaintext|^value$/i;
const EMAIL = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
const RUT = /\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b/g;
const MAX_METADATA_VALUE = 500;

/** Chilean PII masking (Ley 19.628 / 21.719): emails keep the first letter and the domain, RUTs are hidden. */
export function maskPii(value: string): string {
  return maskPiiText(value).slice(0, MAX_METADATA_VALUE);
}

/** Same masking without the metadata length cap (for stored free text such as a change request). */
export function maskPiiText(value: string): string {
  return value.replace(EMAIL, "$1***@$2").replace(RUT, "**.***.***-*");
}

export function publicAuditMetadata(input: Readonly<Record<string, string>> | undefined): Record<string, string> {
  const metadata: Record<string, string> = {};
  for (const [key, value] of Object.entries(input ?? {})) {
    if (SECRET_KEY.test(key)) {
      throw new Error(`audit metadata rejects ${key}`);
    }
    metadata[key] = maskPii(value);
  }
  return metadata;
}

/** Read-side filter. `scope` is the tenant `where` fragment from `@casl/prisma` `accessibleBy()`. */
export interface AuditQuery {
  readonly scope: unknown;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly actorId?: string | undefined;
  readonly eventKey?: string | undefined;
  readonly customerId?: string | undefined;
}

/** Rows are only written by AuditTrail; an unknown value is surfaced as a failure, never dropped. */
function toResult(value: string): AuditResult {
  return AUDIT_RESULTS.find((result) => result === value) ?? "failure";
}

function toAuditView(row: AuditStoredRow): AuditLogView {
  return {
    id: row.id,
    eventKey: row.action,
    entityType: row.entityType,
    recordId: row.entityId,
    actorId: row.actorId,
    customerId: row.customerId,
    result: toResult(row.result),
    correlationId: row.correlationId,
    metadata: row.metadata,
    createdAt: row.at.toISOString(),
  };
}

function filterOf(query: AuditQuery): Parameters<AuditRepository["page"]>[0]["filter"] {
  return {
    scope: query.scope as Parameters<AuditRepository["page"]>[0]["filter"]["scope"],
    from: query.from === undefined ? undefined : new Date(query.from),
    to: query.to === undefined ? undefined : new Date(query.to),
    actorId: query.actorId,
    eventKey: query.eventKey,
    customerId: query.customerId,
  };
}

@Injectable()
export class AuditService {
  constructor(private readonly records: AuditRepository) {}

  record(input: AuditWrite): Promise<unknown> {
    const eventKey = requireAuditEventKey(input.eventKey);
    return this.records.insert({
      action: eventKey,
      entity: "activity",
      entityType: input.entityType ?? "activity",
      entityId: input.subjectId ?? input.actorId,
      actorId: input.actorId,
      subjectId: input.subjectId,
      customerId: input.customerId ?? null,
      correlationId: input.correlationId ?? null,
      result: input.result,
      metadata: publicAuditMetadata(input.metadata),
    });
  }

  async page(
    query: AuditQuery,
    window: { skip: number; take: number; order: "asc" | "desc" },
  ): Promise<{ items: AuditLogView[]; total: number }> {
    const { rows, total } = await this.records.page({ filter: filterOf(query), ...window });
    return { items: rows.map(toAuditView), total };
  }

  /** Newest first, capped at AUDIT_EXPORT_MAX_ROWS. */
  async exportRows(query: AuditQuery): Promise<AuditLogView[]> {
    const { rows } = await this.records.page({ filter: filterOf(query), skip: 0, take: AUDIT_EXPORT_MAX_ROWS, order: "desc" });
    return rows.map(toAuditView);
  }
}
