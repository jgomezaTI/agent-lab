import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api/client";
import { EmptyState } from "../components/EmptyState";
import type { StructuredAuditRecord } from "../types/api";
import { computeUtcRangePreset, type UtcRangePreset } from "../utils/validation";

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
  const [copiedTrace, setCopiedTrace] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function loadEvents(overrides?: { trace_id?: string; from_ts?: string; to_ts?: string }) {
    setLoading(true);
    try {
      const res = await api.listAuditEvents({
        trace_id: overrides?.trace_id ?? traceFilter,
        actor_id: actorFilter,
        tenant_id: tenantFilter,
        product_id: productFilter,
        action: actionFilter,
        outcome: outcomeFilter,
        from_ts: overrides?.from_ts ?? fromTs,
        to_ts: overrides?.to_ts ?? toTs,
      });
      setEvents(res.items);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setTraceFilter(initialTraceFilter);
    if (!initialEvents) {
      void loadEvents({ trace_id: initialTraceFilter }).catch(() => {});
    }
  }, [initialTraceFilter, initialEvents]);

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    if (!initialEvents) {
      void loadEvents().catch(() => {});
    }
  }

  function applyPreset(preset: UtcRangePreset) {
    const range = computeUtcRangePreset(preset);
    setFromTs(range.from_ts);
    setToTs(range.to_ts);
    if (!initialEvents) {
      void loadEvents({ from_ts: range.from_ts, to_ts: range.to_ts }).catch(() => {});
    }
  }

  async function handleCopyTrace(tid: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(tid);
      }
      setCopiedTrace(tid);
      setTimeout(() => setCopiedTrace(null), 2000);
    } catch {
      setCopiedTrace(tid);
    }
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
            Registros JSON inmutables exigidos por Constitution v1.1.0 (solo lectura; `PUT`/`PATCH`/`DELETE` devuelven `405`). Haz clic en cualquier <code className="font-mono text-cyan-300">trace_id</code> para abrir su línea de tiempo correlacionada.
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

      <div className="flex items-center flex-wrap gap-2 text-xs">
        <span className="text-slate-400">Rangos rápidos UTC:</span>
        <button
          type="button"
          onClick={() => applyPreset("last_hour")}
          className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
        >
          Última hora
        </button>
        <button
          type="button"
          onClick={() => applyPreset("today")}
          className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
        >
          Hoy
        </button>
        <button
          type="button"
          onClick={() => applyPreset("last_7_days")}
          className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
        >
          Últimos 7 días
        </button>
        <button
          type="button"
          onClick={() => applyPreset("clear")}
          className="px-2.5 py-1 rounded bg-slate-900 border border-slate-700 hover:bg-slate-800 text-slate-400"
        >
          Limpiar fechas
        </button>
      </div>

      <form onSubmit={handleSearch} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
        <div className="space-y-1">
          <label htmlFor="aud-trace" className="block text-[11px] text-slate-400">Trace ID</label>
          <input
            id="aud-trace"
            value={traceFilter}
            onChange={(e) => setTraceFilter(e.target.value)}
            placeholder="trc_web_..."
            className="w-full rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs font-mono"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="aud-actor" className="block text-[11px] text-slate-400">Actor</label>
          <input
            id="aud-actor"
            value={actorFilter}
            onChange={(e) => setActorFilter(e.target.value)}
            placeholder="usr_customer_admin"
            className="w-full rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="aud-tenant" className="block text-[11px] text-slate-400">Tenant</label>
          <input
            id="aud-tenant"
            value={tenantFilter}
            onChange={(e) => setTenantFilter(e.target.value)}
            placeholder="enaex_brasil"
            className="w-full rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="aud-product" className="block text-[11px] text-slate-400">Producto</label>
          <input
            id="aud-product"
            value={productFilter}
            onChange={(e) => setProductFilter(e.target.value)}
            placeholder="masclientadmin"
            className="w-full rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="aud-action" className="block text-[11px] text-slate-400">Acción</label>
          <input
            id="aud-action"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            placeholder="web.vault.write"
            className="w-full rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs font-mono"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="aud-outcome" className="block text-[11px] text-slate-400">Resultado (outcome)</label>
          <input
            id="aud-outcome"
            value={outcomeFilter}
            onChange={(e) => setOutcomeFilter(e.target.value)}
            placeholder="success / denied"
            className="w-full rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="aud-from" className="block text-[11px] text-slate-400">Desde UTC (from_ts)</label>
          <input
            id="aud-from"
            aria-label="Desde UTC (from_ts)"
            value={fromTs}
            onChange={(e) => setFromTs(e.target.value)}
            placeholder="2026-12-10T00:00:00Z"
            className="w-full rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs font-mono"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="aud-to" className="block text-[11px] text-slate-400">Hasta UTC (to_ts)</label>
          <div className="flex gap-2">
            <input
              id="aud-to"
              aria-label="Hasta UTC (to_ts)"
              value={toTs}
              onChange={(e) => setToTs(e.target.value)}
              placeholder="2026-12-10T23:59:59Z"
              className="flex-1 rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs font-mono"
            />
            <button
              type="submit"
              disabled={loading}
              className="rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-medium text-white px-3 py-1.5 shrink-0"
            >
              {loading ? "..." : "Filtrar"}
            </button>
          </div>
        </div>
      </form>

      {events.length === 0 ? (
        <EmptyState
          title="No hay eventos de auditoría para estos filtros"
          description="Ajusta el rango de fechas o limpia los filtros para ver los eventos inmutables registrados por la consola."
          actionLabel="Limpiar fechas"
          onAction={() => applyPreset("clear")}
        />
      ) : (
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
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedTraceId(ev.trace_id)}
                        className="font-mono text-cyan-300 underline hover:text-cyan-200"
                      >
                        {ev.trace_id}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyTrace(ev.trace_id)}
                        className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300"
                      >
                        {copiedTrace === ev.trace_id ? "Copiado" : "Copiar"}
                      </button>
                    </div>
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
      )}

      {selectedTraceId && (
        <aside
          aria-label="Línea de tiempo correlacionada"
          className="rounded-xl border border-cyan-700/60 bg-slate-900/90 p-4 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-semibold text-cyan-300 font-mono">
                Timeline Correlacionado: {selectedTraceId} ({correlatedTimeline.length} eventos)
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                <strong>before_digest / after_digest</strong> son huellas criptográficas SHA-256 del estado antes y después de una mutación (sin exponer secretos ni PII).
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedTraceId(null)}
              className="px-2.5 py-1 rounded bg-slate-800 text-slate-300 shrink-0"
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
