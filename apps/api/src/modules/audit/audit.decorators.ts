import { SetMetadata, applyDecorators } from "@nestjs/common";

export const AUDIT_EVENT = "auditEvent";
export const AUDIT_OPTIONS = "auditOptions";
export const NO_AUDIT = "noAudit";

/**
 * Declarative audit details. Values are read from the handler result (or the
 * request body/params on failure) and stored as masked string metadata.
 */
export interface AuditOptions {
  /** Event recorded when the handler throws. Defaults to the success key. */
  readonly onFailure?: string;
  /** Entity type stored in `entity_type`. `Customer` also means the record id is the tenant id. */
  readonly entity?: string;
  /** Metadata name -> result field. */
  readonly fields?: Readonly<Record<string, string>>;
  /** Metadata name -> result field whose non-null/non-empty presence is recorded as `"true"` / `"false"`. */
  readonly presentFields?: Readonly<Record<string, string>>;
  /** Internal audit-only result keys removed from the returned HTTP response object after auditing. */
  readonly stripFields?: readonly string[];
  /** Constant metadata, for example `{ softDelete: "true" }`. */
  readonly flags?: Readonly<Record<string, string>>;
  /** Store the request body keys as `changedFields`. */
  readonly shouldRecordChangedFields?: boolean;
  /** Add `ipFingerprint` (salted SHA-256 prefix) and a truncated `userAgent`. */
  readonly shouldRecordRequestMeta?: boolean;
  /** Result field whose `false` or `"failed"` value records the event as a failure. */
  readonly resultField?: string;
  /**
   * Default true: the handler and its success row share the request transaction. Set false for
   * handlers whose writes must survive a rejection (refresh-token reuse revokes the family, then
   * answers 401) or that do long work (a repository scan clones outside any transaction and
   * persists in its own short transaction). The audit row is then written right after the handler.
   */
  readonly isTransactional?: boolean;
}

/** Records an append-only activity event. The key must exist in the audit catalog. */
export const Audit = (eventKey: string, options: AuditOptions = {}): MethodDecorator =>
  applyDecorators(SetMetadata(AUDIT_EVENT, eventKey), SetMetadata(AUDIT_OPTIONS, options));

/** Explicit opt-out. The reason is required and is not a substitute for a catalog key. */
export const NoAudit = (reason: string): MethodDecorator => SetMetadata(NO_AUDIT, reason);
