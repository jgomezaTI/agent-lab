import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api/client";
import type { StructuredAuditRecord } from "../types/api";

interface AuditExplorerPageProps {
  initialTraceFilter?: string;
  initialEvents?: StructuredAuditRecord[];
}

export function AuditExplorerPage({
  initialTraceFilter = "",
  initialEvents,
}: AuditExplorerPageProps) {
  const [traceFilter, setTraceFilter] = useState(initialTraceFilter);
  const [actorFilter, setActorFilter] = useState("");
  const [tenantFilter, setTenantFilter] = useState("");
  const [productFilter, setProductFilter] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [outcomeFilter, setOutcomeFilter] = useState("");
  const [fromTs, setFromTs] = useState("");
  const [toTs, setToTs] = useState("");
  const [events, setEvents] = useState<StructuredAuditRecord[]>(initialEvents ?? []);
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);

  async function loadEvents(traceOverride?: string) {
    const res = await api.listAuditEvents({
      trace_id: traceOverride ?? traceFilter,
      actor_id: actorFilter,
      tenant_id: tenantFilter,
      product_id: productFilter,
      action: actionFilter,
      outcome: outcomeFilter,
      from_ts: fromTs,
      to_ts: toTs,
    });
    setEvents(res.items);
  }

  useEffect(() => {
    setTraceFilter(initialTraceFilter);
    if (!initialEvents) {
      void loadEvents(initialTraceFilter).catch(() => {});
    }
  }, [initialTraceFilter, initialEvents]);

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    void loadEvents().catch(() => {});
  }

  const exportParams = new URLSearchParams(
    Object.entries({
      trace_id: traceFilter,
      actor_id: actorFilter,
      tenant_id: tenantFilter,
      product_id: productFilter,
      action: actionFilter,
      outcome: outcomeFilter,
      from_ts: fromTs,
      to_ts: toTs,
    }).filter(([, v]) => v.trim().length > 0),
  ).toString();

  const correlatedTimeline = selectedTraceId
    ? events.filter((ev) => ev.trace_id === selectedTraceId)
    : [];

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">Explorador de Auditoría Forense (Append-Only)</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Registros JSON inmutables exigidos por Constitution v1.1.0 (solo lectura). Haz clic en un trace_id para abrir la línea de tiempo correlacionada.
          </p>
        </div>
        <div className="flex gap-2 text-xs">
          <a
            href={`/api/v1/audit/export?format=jsonl${exportParams ? `&${exportParams}` : ""}`}
            className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-cyan-300"
          >
            Exportar JSONL
          </a>
          <a
            href={`/api/v1/audit/export?format=csv${exportParams ? `&${exportParams}` : ""}`}
            className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-cyan-300"
          >
            Exportar CSV
          </a>
        </div>
      </div>

      <form onSubmit={handleSearch} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
        <input
          value={traceFilter}
          onChange={(e) => setTraceFilter(e.target.value)}
          placeholder="trace_id"
          className="rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs"
        />
        <input
          value={actorFilter}
          onChange={(e) => setActorFilter(e.target.value)}
          placeholder="actor_id"
          className="rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs"
        />
        <input
          value={tenantFilter}
          onChange={(e) => setTenantFilter(e.target.value)}
          placeholder="tenant_id"
          className="rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs"
        />
        <input
          value={productFilter}
          onChange={(e) => setProductFilter(e.target.value)}
          placeholder="product_id"
          className="rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs"
        />
        <input
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          placeholder="action"
          className="rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs"
        />
        <input
          value={outcomeFilter}
          onChange={(e) => setOutcomeFilter(e.target.value)}
          placeholder="outcome (success/denied)"
          className="rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs"
        />
        <input
          aria-label="Desde UTC (from_ts)"
          value={fromTs}
          onChange={(e) => setFromTs(e.target.value)}
          placeholder="from_ts (ISO-8601 UTC)"
          className="rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs"
        />
        <div className="flex gap-2">
          <input
            aria-label="Hasta UTC (to_ts)"
            value={toTs}
            onChange={(e) => setToTs(e.target.value)}
            placeholder="to_ts (ISO-8601 UTC)"
            className="flex-1 rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs"
          />
          <button type="submit" className="rounded bg-cyan-600 hover:bg-cyan-500 text-xs font-medium text-white px-3 py-1.5">
            Filtrar
          </button>
        </div>
      </form>

      <div className="rounded-xl border border-slate-800 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-900 text-slate-400 border-b border-slate-800">
            <tr>
              <th className="p-2.5">Timestamp (UTC)</th>
              <th className="p-2.5">Trace ID</th>
              <th className="p-2.5">Actor / Rol</th>
              <th className="p-2.5">Tenant / Producto</th>
              <th className="p-2.5">Acción</th>
              <th className="p-2.5">Outcome</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70 bg-slate-950">
            {events.map((ev) => (
              <tr key={ev.event_id} className="hover:bg-slate-900/50">
                <td className="p-2.5 font-mono text-slate-400 whitespace-nowrap">{ev.timestamp}</td>
                <td className="p-2.5">
                  <button
                    type="button"
                    onClick={() => setSelectedTraceId(ev.trace_id)}
                    className="font-mono text-cyan-300 underline hover:text-cyan-200"
                  >
                    {ev.trace_id}
                  </button>
                </td>
                <td className="p-2.5">
                  {ev.actor_id} <span className="text-slate-500">({ev.role})</span>
                </td>
                <td className="p-2.5 text-slate-300">
                  {ev.tenant_id} / {ev.product_id}
                </td>
                <td className="p-2.5 font-mono text-slate-200">{ev.action}</td>
                <td className="p-2.5">
                  <span
                    className={`px-2 py-0.5 rounded ${
                      ev.outcome === "denied" || ev.outcome === "failed"
                        ? "bg-rose-950 text-rose-300"
                        : "bg-emerald-950 text-emerald-300"
                    }`}
                  >
                    {ev.outcome}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selectedTraceId && (
        <aside
          aria-label="Línea de tiempo correlacionada"
          className="rounded-xl border border-cyan-700/60 bg-slate-900/90 p-4 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-cyan-300 font-mono">
              Timeline Correlacionado: {selectedTraceId} ({correlatedTimeline.length} eventos)
            </h2>
            <button
              type="button"
              onClick={() => setSelectedTraceId(null)}
              className="px-2.5 py-1 rounded bg-slate-800 text-slate-300"
            >
              Cerrar
            </button>
          </div>
          <ol className="space-y-2 border-l border-cyan-800 pl-4">
            {correlatedTimeline.map((ev) => (
              <li key={ev.event_id} className="space-y-0.5">
                <div className="font-mono text-slate-200">
                  {ev.timestamp} · {ev.action} ({ev.outcome})
                </div>
                <div className="text-slate-400">
                  Actor: {ev.actor_id} ({ev.role}) · Recurso: {ev.resource_type}/{ev.resource_id}
                </div>
                {(ev.before_digest || ev.after_digest) && (
                  <div className="font-mono text-slate-500">
                    before={ev.before_digest ?? "null"} → after={ev.after_digest ?? "null"}
                  </div>
                )}
              </li>
            ))}
          </ol>
        </aside>
      )}
    </div>
  );
}
