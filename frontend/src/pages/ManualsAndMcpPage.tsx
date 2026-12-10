import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../api/client";
import type { ManualRecord, McpServerRecord, WebSessionContext } from "../types/api";

interface ManualsAndMcpPageProps {
  session: WebSessionContext;
}

export function ManualsAndMcpPage({ session }: ManualsAndMcpPageProps) {
  const defaultTenant = session.tenant_ids.find((t) => t !== "*") ?? "enaex_brasil";
  const [manuals, setManuals] = useState<ManualRecord[]>([]);
  const [servers, setServers] = useState<McpServerRecord[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  const [title, setTitle] = useState("Guía de Operación");
  const [content, setContent] = useState("# Reglas\n\nLas matrículas masivas usan CSV UTF-8.");
  const [serverId, setServerId] = useState("mcp_moodle_bridge");
  const [serverUrl, setServerUrl] = useState("https://mcp.enaex.local/bridge");
  const [quotaDrafts, setQuotaDrafts] = useState<Record<string, number>>({});

  async function refresh() {
    const [m, s] = await Promise.all([api.listManuals(), api.listMcpServers()]);
    setManuals(m.items);
    setServers(s.items);
    const nextDrafts: Record<string, number> = {};
    for (const srv of s.items) {
      nextDrafts[srv.server_id] = srv.rate_limit_rpm;
    }
    setQuotaDrafts(nextDrafts);
  }

  useEffect(() => {
    void refresh().catch(() => {});
  }, []);

  async function handleUploadManual(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await api.uploadManual({
        tenant_id: defaultTenant,
        product_id: "masclientadmin",
        title,
        content,
        format: "markdown",
        version: "1.0",
      });
      setMsg(`Manual '${title}' procesado por el pipeline de conocimiento.`);
      await refresh();
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : "Error subiendo manual");
    }
  }

  async function handleCreateMcp(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await api.createMcpServer({
        tenant_id: defaultTenant,
        product_id: "masclientadmin",
        server_id: serverId,
        display_name: serverId,
        transport_url: serverUrl,
        rate_limit_rpm: 120,
      });
      setMsg(`Servidor MCP '${serverId}' registrado.`);
      await refresh();
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : "Error creando servidor MCP");
    }
  }

  async function handleUpdateQuota(srv: McpServerRecord, enabledOverride?: boolean) {
    setMsg(null);
    try {
      await api.updateMcpServer(srv.server_id, {
        tenant_id: srv.tenant_id,
        expected_version_token: srv.version_token,
        rate_limit_rpm: quotaDrafts[srv.server_id] ?? srv.rate_limit_rpm,
        enabled: enabledOverride ?? srv.enabled,
      });
      setMsg(`Servidor MCP '${srv.server_id}' actualizado.`);
      await refresh();
    } catch (err) {
      setMsg(err instanceof ApiError ? `Error (${err.status}): ${err.message}` : "Error actualizando cuota MCP");
    }
  }

  async function handleKillSwitch(srv: McpServerRecord) {
    setMsg(null);
    try {
      await api.toggleMcpKillSwitch(srv.server_id, {
        tenant_id: srv.tenant_id,
        enabled: !srv.kill_switch_active,
        expected_version_token: srv.version_token,
        reason: srv.kill_switch_active ? "Release kill-switch via console" : "Emergency kill-switch via console",
      });
      await refresh();
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : "Error actualizando kill-switch");
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold text-white">Manuales de Conocimiento & MCP Gateway</h1>
      {msg && (
        <div className="rounded-lg bg-slate-900 border border-cyan-700/50 p-3 text-xs text-cyan-200">{msg}</div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
          <form onSubmit={handleUploadManual} className="space-y-2.5">
            <h2 className="text-sm font-semibold text-white">Subir Manual (.md / .txt / .tex)</h2>
            <input value={title} onChange={(e) => setTitle(e.target.value)} className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs" />
            <textarea rows={3} value={content} onChange={(e) => setContent(e.target.value)} className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs font-mono" />
            <button type="submit" className="px-4 py-2 rounded bg-cyan-600 hover:bg-cyan-500 text-xs font-medium text-white">
              Ingestar Manual
            </button>
          </form>
          <div className="space-y-2">
            {manuals.map((m) => (
              <div key={m.document_id} className="rounded border border-slate-800 bg-slate-950 p-2.5 text-xs flex justify-between items-center gap-2">
                <div>
                  <div className="font-medium text-slate-200">{m.title}</div>
                  <div className="text-slate-400">{m.document_id} · v{m.product_version} · {m.status}</div>
                </div>
                <div className="flex gap-1.5">
                  {m.status === "quarantined_suspicious" && (
                    <button
                      type="button"
                      onClick={() => void api.remediateManual(m.document_id, m.tenant_id, "Sanitized in Web UI", "# Contenido saneado").then(refresh)}
                      className="px-2 py-1 rounded bg-emerald-700 text-white"
                    >
                      Remediar
                    </button>
                  )}
                  {m.status !== "retired" && (
                    <button
                      type="button"
                      onClick={() => void api.retireManual(m.document_id, m.tenant_id, "Retired in Web UI").then(refresh)}
                      className="px-2 py-1 rounded bg-slate-800 text-slate-300"
                    >
                      Retirar
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
          <form onSubmit={handleCreateMcp} className="space-y-2.5">
            <h2 className="text-sm font-semibold text-white">Servidores MCP, Cuotas & Kill-Switch</h2>
            <input value={serverId} onChange={(e) => setServerId(e.target.value)} className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs" />
            <input value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs" />
            <button type="submit" className="px-4 py-2 rounded bg-cyan-600 hover:bg-cyan-500 text-xs font-medium text-white">
              Registrar Servidor MCP
            </button>
          </form>
          <div className="space-y-2">
            {servers.map((s) => (
              <div key={s.server_id} className="rounded border border-slate-800 bg-slate-950 p-2.5 text-xs space-y-2">
                <div className="flex justify-between items-center gap-2">
                  <div>
                    <div className="font-medium text-slate-200">{s.display_name}</div>
                    <div className="text-slate-400">
                      {s.kill_switch_active ? "KILL-SWITCH ACTIVO" : s.enabled ? "Habilitado" : "Deshabilitado"}
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleUpdateQuota(s, !s.enabled)}
                      className="px-2 py-1 rounded bg-slate-800 text-slate-200"
                    >
                      {s.enabled ? "Deshabilitar" : "Habilitar"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleKillSwitch(s)}
                      className={`px-2.5 py-1 rounded text-white ${s.kill_switch_active ? "bg-emerald-700" : "bg-rose-700"}`}
                    >
                      {s.kill_switch_active ? "Reactivar" : "Kill-Switch"}
                    </button>
                  </div>
                </div>
                <div className="flex items-center gap-2 pt-1 border-t border-slate-800/80">
                  <label className="text-slate-400">Cuota (rpm):</label>
                  <input
                    aria-label={`Cuota rpm ${s.server_id}`}
                    type="number"
                    min={1}
                    value={quotaDrafts[s.server_id] ?? s.rate_limit_rpm}
                    onChange={(e) =>
                      setQuotaDrafts((prev) => ({ ...prev, [s.server_id]: Number(e.target.value) || 1 }))
                    }
                    className="w-24 rounded bg-slate-900 border border-slate-700 px-2 py-1 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => void handleUpdateQuota(s)}
                    className="px-2.5 py-1 rounded bg-cyan-700 hover:bg-cyan-600 text-white"
                  >
                    Guardar Cuota
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
