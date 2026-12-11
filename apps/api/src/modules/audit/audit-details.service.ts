import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
import type { AuditOptions } from "./audit.decorators.js";

export interface AuditRequestShape {
  readonly body?: unknown;
  readonly params?: Readonly<Record<string, string>>;
  readonly ip?: string | undefined;
  readonly headers?: Readonly<Record<string, string | string[] | undefined>>;
}

const IP_HASH_CHARS = 16;
const USER_AGENT_CHARS = 120;

function requestMeta(request: AuditRequestShape): Record<string, string> {
  const agent = request.headers?.["user-agent"];
  const ip = typeof request.ip === "string" ? request.ip : "";
  return {
    ipFingerprint: createHash("sha256").update(`agentlab-audit:${ip}`).digest("hex").slice(0, IP_HASH_CHARS),
    userAgent: (typeof agent === "string" ? agent : "").slice(0, USER_AGENT_CHARS),
  };
}

export interface ResolvedAuditDetails {
  readonly customerId: string | null;
  readonly recordId: string | null;
  readonly entityType: string;
  readonly metadata: Record<string, string>;
  readonly isFailed: boolean;
}

function record(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}

function text(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map((item) => String(item)).join(",");
  return null;
}

function firstText(...values: unknown[]): string | null {
  for (const value of values) {
    const found = text(value);
    if (found !== null && found.length > 0) return found;
  }
  return null;
}

/** Turns declarative `@Audit` options into the stored row fields. */
@Injectable()
export class AuditDetailsResolver {
  resolve(options: AuditOptions, request: AuditRequestShape, result: unknown): ResolvedAuditDetails {
    const output = record(result);
    const body = record(request.body);
    const params = request.params ?? {};
    const recordId = firstText(output["id"], params["id"]);
    const isCustomer = options.entity === "Customer";
    const customerId = isCustomer
      ? recordId
      : firstText(output["customerId"], body["customerId"]);
    return {
      customerId,
      recordId,
      entityType: options.entity ?? "activity",
      metadata: { ...this.metadata(options, output, body), ...(options.shouldRecordRequestMeta === true ? requestMeta(request) : {}) },
      isFailed: this.failedByResult(options, output),
    };
  }

  private metadata(
    options: AuditOptions,
    output: Readonly<Record<string, unknown>>,
    body: Readonly<Record<string, unknown>>,
  ): Record<string, string> {
    const metadata: Record<string, string> = { ...options.flags };
    for (const [name, field] of Object.entries(options.fields ?? {})) {
      const value = text(output[field]);
      if (value !== null) metadata[name] = value;
    }
    if (options.shouldRecordChangedFields === true) metadata["changedFields"] = Object.keys(body).sort().join(",");
    return metadata;
  }

  private failedByResult(options: AuditOptions, output: Readonly<Record<string, unknown>>): boolean {
    if (options.resultField === undefined) return false;
    const value = output[options.resultField];
    return value === false || value === "failed";
  }
}
