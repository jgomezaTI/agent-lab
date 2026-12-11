import { Injectable, MethodNotAllowedException, StreamableFile } from "@nestjs/common";
import type { AuditExportFormat, AuditExportQuery, AuditListQuery, AuditLogView } from "@agentlab/contracts/audit";
import type { Page } from "@agentlab/contracts/pagination";
import { pageWindow, toPage } from "../../http/page.js";
import { AuditService, type AuditQuery } from "../audit/index.js";
import { ensureCustomer, scopeWhere, type TenantContext } from "../authz/index.js";

const CSV_COLUMNS = [
  "createdAt",
  "eventKey",
  "result",
  "actorId",
  "customerId",
  "entityType",
  "recordId",
  "correlationId",
  "metadata",
] as const;

/** Export body plus the fields the audit row records (`format`, `rowCount`). */
export class AuditExportFile extends StreamableFile {
  constructor(
    body: Buffer,
    readonly format: AuditExportFormat,
    readonly rowCount: number,
  ) {
    super(body, {
      type: format === "csv" ? "text/csv; charset=utf-8" : "application/x-ndjson; charset=utf-8",
      disposition: `attachment; filename="audit-logs.${format}"`,
    });
  }
}

/** Quotes every cell and neutralises spreadsheet formulas (`=`, `+`, `-`, `@`, tab, CR). */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

function csvRow(row: AuditLogView): string {
  const cells: Record<(typeof CSV_COLUMNS)[number], string> = {
    createdAt: row.createdAt,
    eventKey: row.eventKey,
    result: row.result,
    actorId: row.actorId,
    customerId: row.customerId ?? "",
    entityType: row.entityType,
    recordId: row.recordId,
    correlationId: row.correlationId ?? "",
    metadata: JSON.stringify(row.metadata),
  };
  return CSV_COLUMNS.map((column) => csvCell(cells[column])).join(",");
}

export function renderExport(rows: readonly AuditLogView[], format: AuditExportFormat): string {
  if (format === "jsonl") return rows.map((row) => JSON.stringify(row)).join("\n") + (rows.length > 0 ? "\n" : "");
  return [CSV_COLUMNS.join(","), ...rows.map(csvRow)].join("\r\n") + "\r\n";
}

@Injectable()
export class AuditLogService {
  constructor(private readonly audit: AuditService) {}

  async list(tenant: TenantContext, query: AuditListQuery): Promise<Page<AuditLogView>> {
    const window = pageWindow(query);
    const { items, total } = await this.audit.page(this.query(tenant, "auditoria:ver", query), {
      skip: window.skip,
      take: window.take,
      order: query.order,
    });
    return toPage(items, total, query);
  }

  async export(tenant: TenantContext, query: AuditExportQuery): Promise<AuditExportFile> {
    const rows = await this.audit.exportRows(this.query(tenant, "auditoria:exportar", query));
    return new AuditExportFile(Buffer.from(renderExport(rows, query.format), "utf8"), query.format, rows.length);
  }

  /** The audit trail is append-only over HTTP too. */
  rejectMutation(): never {
    throw new MethodNotAllowedException({ reason: "append_only" });
  }

  private query(tenant: TenantContext, permission: string, filters: Omit<AuditQuery, "scope">): AuditQuery {
    if (filters.customerId !== undefined) ensureCustomer(tenant, permission, filters.customerId);
    return {
      scope: scopeWhere(tenant, permission, "AuditLog"),
      from: filters.from,
      to: filters.to,
      actorId: filters.actorId,
      eventKey: filters.eventKey,
      customerId: filters.customerId,
    };
  }
}
