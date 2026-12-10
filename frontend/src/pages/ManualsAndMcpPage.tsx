import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { api, ApiError } from "../api/client";
import { EmptyState } from "../components/EmptyState";
import { FormField } from "../components/FormField";
import type { NavTab } from "../components/Layout";
import type {
  ManualRecord,
  McpServerRecord,
  ProductRecord,
  WebSessionContext,
} from "../types/api";
import {
  canWriteConfig,
  validateHttpsGitUrl,
  validateManualFile,
  validateProductId,
} from "../utils/validation";

interface ManualsAndMcpPageProps {
  session: WebSessionContext;
  onSelectTab?: (tab: NavTab) => void;
  initialProducts?: ProductRecord[];
}

export function ManualsAndMcpPage({
  session,
  onSelectTab,
  initialProducts,
}: ManualsAndMcpPageProps) {
  const defaultTenant = session.tenant_ids.find((t) => t !== "*") ?? "enaex_brasil";
  const writable = canWriteConfig(session);
  const [products, setProducts] = useState<ProductRecord[]>(initialProducts ?? []);
  const [manuals, setManuals] = useState<ManualRecord[]>([]);
  const [servers, setServers] = useState<McpServerRecord[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Manual form state
  const [manualProductId, setManualProductId] = useState(initialProducts?.[0]?.product_id ?? "");
  const [title, setTitle] = useState("");
  const [version, setVersion] = useState("1.0");
  const [format, setFormat] = useState<"markdown" | "text" | "latex">("markdown");
  const [classification, setClassification] = useState<"public" | "internal" | "confidential" | "restricted">("internal");
  const [content, setContent] = useState("");
  const [manualErrors, setManualErrors] = useState<Record<string, string>>({});

  // MCP form state
  const [mcpProductId, setMcpProductId] = useState(initialProducts?.[0]?.product_id ?? "");
  const [serverId, setServerId] = useState("");
  const [serverUrl, setServerUrl] = useState("");
  const [rateLimitRpm, setRateLimitRpm] = useState(120);
  const [mcpErrors, setMcpErrors] = useState<Record<string, string>>({});
  const [quotaDrafts, setQuotaDrafts] = useState<Record<string, number>>({});

  async function refresh() {
    const [p, m, s] = await Promise.allSettled([
      initialProducts ? Promise.resolve({ items: initialProducts }) : api.listProducts(),
      api.listManuals(),
      api.listMcpServers(),
    ]);
    if (p.status === "fulfilled") {
      setProducts(p.value.items);
      const firstId = p.value.items[0]?.product_id ?? "";
      if (!manualProductId && firstId) setManualProductId(firstId);
      if (!mcpProductId && firstId) setMcpProductId(firstId);
    }
    if (m.status === "fulfilled") setManuals(m.value.items);
    if (s.status === "fulfilled") {
      setServers(s.value.items);
      const nextDrafts: Record<string, number> = {};
      for (const srv of s.value.items) nextDrafts[srv.server_id] = srv.rate_limit_rpm;
      setQuotaDrafts(nextDrafts);
    }
  }

  useEffect(() => {
    void refresh().catch(() => {});
  }, []);

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const { error, inferredFormat } = validateManualFile(file);
    if (error) {
      setManualErrors((prev) => ({ ...prev, file: error }));
      e.target.value = "";
      return;
    }
    setManualErrors((prev) => {
      const next = { ...prev };
      delete next.file;
      return next;
    });
    const text = await file.text();
    setContent(text);
    setFormat(inferredFormat);
    if (!title.trim()) {
      setTitle(file.name.replace(/\.(md|txt|tex)$/i, ""));
    }
  }

  async function handleUploadManual(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    const errors: Record<string, string> = {};
    if (!manualProductId) errors.manualProductId = "Selecciona un Producto registrado antes de subir el manual.";
    if (!title.trim()) errors.title = "El título del manual es obligatorio.";
    if (!content.trim()) errors.content = "Adjunta un archivo .md/.txt/.tex o pega el contenido del manual.";
    setManualErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSubmitting(true);
    try {
      await api.uploadManual({
        tenant_id: defaultTenant,
        product_id: manualProductId,
        title: title.trim(),
        content,
        format,
        version: version.trim() || "1.0",
        classification,
      });
      setMsg(`Manual '${title.trim()}' indexado para el producto '${manualProductId}'.`);
      setTitle("");
      setContent("");
      await refresh();
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : "Error subiendo manual");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateMcp(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    const errors: Record<string, string> = {};
    if (!mcpProductId) errors.mcpProductId = "Selecciona el Producto que usará este servidor MCP.";
    const sidErr = validateProductId(serverId);
    if (sidErr) errors.serverId = sidErr.replace("product_id", "server_id");
    const urlErr = validateHttpsGitUrl(serverUrl);
    if (urlErr) errors.serverUrl = "La URL del servidor MCP debe comenzar con https:// (ej. https://mcp.enaex.local/bridge).";
    setMcpErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSubmitting(true);
    try {
      await api.createMcpServer({
        tenant_id: defaultTenant,
        product_id: mcpProductId,
        server_id: serverId.trim(),
        display_name: serverId.trim(),
        transport_url: serverUrl.trim(),
        rate_limit_rpm: rateLimitRpm,
      });
      setMsg(`Servidor MCP '${serverId.trim()}' registrado en el allowlist de '${mcpProductId}'.`);
      setServerId("");
      setServerUrl("");
      await refresh();
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : "Error creando servidor MCP");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpdateQuota(srv: McpServerRecord, enabledOverride?: boolean) {
    setMsg(null);
    setSubmitting(true);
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
    } finally {
      setSubmitting(false);
    }
  }

  async function handleKillSwitch(srv: McpServerRecord) {
    setMsg(null);
    setSubmitting(true);
    try {
      await api.toggleMcpKillSwitch(srv.server_id, {
        tenant_id: srv.tenant_id,
        enabled: !srv.kill_switch_active,
        expected_version_token: srv.version_token,
        reason: srv.kill_switch_active
          ? "Release kill-switch via console"
          : "Emergency kill-switch via console",
      });
      await refresh();
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : "Error actualizando kill-switch");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Manuales de Conocimiento & MCP Gateway</h1>
        <p className="text-xs text-slate-400 mt-1">
          Sube documentación oficial (`.md`, `.txt`, `.tex`) para respuestas con citas verificadas y controla cuotas o el corte de emergencia (*Kill-Switch*) de tus servidores MCP.
        </p>
      </div>

      {!writable && (
        <div role="note" className="rounded-lg bg-amber-950/60 border border-amber-700/60 p-3 text-xs text-amber-200">
          Modo solo lectura: tu rol ({session.roles.join(", ")}) puede inspeccionar manuales y servidores MCP, pero no modificarlos.
        </div>
      )}

      {products.length === 0 && (
        <div role="note" className="rounded-lg bg-amber-950/50 border border-amber-700/60 p-3 text-xs text-amber-200 flex items-center justify-between gap-2">
          <span>Aún no hay productos registrados. Crea un Producto primero para asociar manuales o servidores MCP.</span>
          {onSelectTab && (
            <button
              type="button"
              onClick={() => onSelectTab("repos")}
              className="px-2.5 py-1 rounded bg-amber-700 text-white shrink-0"
            >
              Crear Producto
            </button>
          )}
        </div>
      )}

      {msg && (
        <div role="status" className="rounded-lg bg-slate-900 border border-cyan-700/50 p-3 text-xs text-cyan-200">
          {msg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
          {writable && (
            <form onSubmit={handleUploadManual} noValidate className="space-y-3">
              <h2 className="text-sm font-semibold text-white">Subir Manual de Conocimiento</h2>

              <FormField
                id="manual-product"
                label="Producto asociado"
                required
                helper="El Chat Playground buscará este manual al consultar sobre el producto elegido."
                error={manualErrors.manualProductId}
              >
                <select
                  id="manual-product"
                  value={manualProductId}
                  onChange={(e) => setManualProductId(e.target.value)}
                  className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs"
                >
                  <option value="">-- Selecciona un Producto --</option>
                  {products.map((p) => (
                    <option key={p.product_id} value={p.product_id}>
                      {p.display_name} ({p.product_id})
                    </option>
                  ))}
                </select>
              </FormField>

              <FormField
                id="manual-file"
                label="Cargar archivo desde tu equipo (opcional)"
                helper="Acepta .md, .txt o .tex hasta 5 MB. También puedes pegar texto abajo."
                error={manualErrors.file}
              >
                <input
                  id="manual-file"
                  type="file"
                  accept=".md,.txt,.tex"
                  onChange={(e) => void handleFileSelect(e)}
                  className="w-full text-xs text-slate-300 file:mr-3 file:py-1 file:px-3 file:rounded file:border-0 file:bg-slate-800 file:text-cyan-300 hover:file:bg-slate-700"
                />
              </FormField>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <FormField
                  id="manual-title"
                  label="Título"
                  required
                  example="Guía de Matrículas"
                  error={manualErrors.title}
                >
                  <input
                    id="manual-title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Guía de Operación"
                    className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs"
                  />
                </FormField>

                <FormField id="manual-version" label="Versión" example="1.0">
                  <input
                    id="manual-version"
                    value={version}
                    onChange={(e) => setVersion(e.target.value)}
                    className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs font-mono"
                  />
                </FormField>

                <FormField id="manual-format" label="Formato">
                  <select
                    id="manual-format"
                    value={format}
                    onChange={(e) => setFormat(e.target.value as "markdown" | "text" | "latex")}
                    className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs"
                  >
                    <option value="markdown">Markdown (.md)</option>
                    <option value="text">Texto plano (.txt)</option>
                    <option value="latex">LaTeX (.tex)</option>
                  </select>
                </FormField>
              </div>

              <FormField
                id="manual-classification"
                label="Clasificación de acceso"
                helper="Controla qué roles pueden recibir citas de este manual (role_ceilings)."
              >
                <select
                  id="manual-classification"
                  value={classification}
                  onChange={(e) =>
                    setClassification(
                      e.target.value as "public" | "internal" | "confidential" | "restricted",
                    )
                  }
                  className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs"
                >
                  <option value="public">public (todos los usuarios)</option>
                  <option value="internal">internal (usuarios y clientes autorizados)</option>
                  <option value="confidential">confidential (solo administradores y operadores)</option>
                  <option value="restricted">restricted (solo operadores internos)</option>
                </select>
              </FormField>

              <FormField
                id="manual-content"
                label="Contenido del manual"
                required
                helper="El sanitizador anti prompt-injection enviará a cuarentena contenido sospechoso automáticamente."
                error={manualErrors.content}
              >
                <textarea
                  id="manual-content"
                  rows={4}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="# Reglas de Matrícula&#10;&#10;Las matrículas masivas usan archivo CSV UTF-8..."
                  className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs font-mono"
                />
              </FormField>

              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-medium text-white"
              >
                {submitting ? "Ingestando..." : "Ingestar Manual"}
              </button>
            </form>
          )}

          <div className="space-y-2 pt-2 border-t border-slate-800">
            <h3 className="text-xs font-semibold text-slate-300">Manuales Indexados ({manuals.length})</h3>
            {manuals.length === 0 ? (
              <EmptyState
                title="Sin manuales cargados"
                description="Sube al menos un manual en Markdown, texto o LaTeX para que el Chat Playground responda con citas verificadas."
              />
            ) : (
              manuals.map((m) => (
                <div key={m.document_id} className="rounded border border-slate-800 bg-slate-950 p-2.5 text-xs flex justify-between items-center gap-2">
                  <div>
                    <div className="font-medium text-slate-200">{m.title}</div>
                    <div className="text-slate-400">
                      {m.product_id} · {m.document_id} · v{m.product_version} · {m.classification} · {m.status}
                    </div>
                  </div>
                  {writable && (
                    <div className="flex gap-1.5">
                      {m.status === "quarantined_suspicious" && (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() =>
                            void api
                              .remediateManual(m.document_id, m.tenant_id, "Sanitized in Web UI", "# Contenido saneado")
                              .then(refresh)
                          }
                          className="px-2 py-1 rounded bg-emerald-700 text-white"
                        >
                          Remediar
                        </button>
                      )}
                      {m.status !== "retired" && (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() =>
                            void api.retireManual(m.document_id, m.tenant_id, "Retired in Web UI").then(refresh)
                          }
                          className="px-2 py-1 rounded bg-slate-800 text-slate-300"
                        >
                          Retirar
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
          {writable && (
            <form onSubmit={handleCreateMcp} noValidate className="space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-white">Servidores MCP, Cuotas & Kill-Switch</h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  El <strong>Kill-Switch</strong> detiene de inmediato todas las llamadas al servidor MCP en caso de incidente y queda registrado en auditoría.
                </p>
              </div>

              <FormField
                id="mcp-product"
                label="Producto asociado"
                required
                error={mcpErrors.mcpProductId}
              >
                <select
                  id="mcp-product"
                  value={mcpProductId}
                  onChange={(e) => setMcpProductId(e.target.value)}
                  className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs"
                >
                  <option value="">-- Selecciona un Producto --</option>
                  {products.map((p) => (
                    <option key={p.product_id} value={p.product_id}>
                      {p.display_name} ({p.product_id})
                    </option>
                  ))}
                </select>
              </FormField>

              <FormField
                id="mcp-server-id"
                label="Identificador del Servidor MCP (server_id)"
                required
                helper="Nombre único en minúsculas sin espacios."
                example="mcp_moodle_bridge"
                error={mcpErrors.serverId}
              >
                <input
                  id="mcp-server-id"
                  value={serverId}
                  onChange={(e) => setServerId(e.target.value)}
                  placeholder="mcp_moodle_bridge"
                  className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs font-mono"
                />
              </FormField>

              <FormField
                id="mcp-url"
                label="URL de transporte HTTPS"
                required
                helper="Endpoint del servidor MCP autorizado en el Gateway."
                example="https://mcp.enaex.local/bridge"
                error={mcpErrors.serverUrl}
              >
                <input
                  id="mcp-url"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="https://mcp.enaex.local/bridge"
                  className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs font-mono"
                />
              </FormField>

              <FormField
                id="mcp-rpm"
                label="Cuota inicial (invocaciones por minuto)"
                helper="Protege el backend del producto contra ráfagas o bucles de agentes."
                example="120"
              >
                <input
                  id="mcp-rpm"
                  type="number"
                  min={1}
                  value={rateLimitRpm}
                  onChange={(e) => setRateLimitRpm(Number(e.target.value) || 60)}
                  className="w-32 rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs"
                />
              </FormField>

              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-medium text-white"
              >
                {submitting ? "Registrando..." : "Registrar Servidor MCP"}
              </button>
            </form>
          )}

          <div className="space-y-2 pt-2 border-t border-slate-800">
            <h3 className="text-xs font-semibold text-slate-300">Servidores Registrados ({servers.length})</h3>
            {servers.length === 0 ? (
              <EmptyState
                title="Sin servidores MCP registrados"
                description="Registra tus servidores MCP autorizados para gestionar cuotas RPM y activar el Kill-Switch de emergencia desde la consola."
              />
            ) : (
              servers.map((s) => (
                <div key={s.server_id} className="rounded border border-slate-800 bg-slate-950 p-2.5 text-xs space-y-2">
                  <div className="flex justify-between items-center gap-2">
                    <div>
                      <div className="font-medium text-slate-200">
                        {s.display_name} <span className="text-slate-500 font-mono">({s.product_id})</span>
                      </div>
                      <div className={s.kill_switch_active ? "text-rose-400 font-semibold" : "text-slate-400"}>
                        {s.kill_switch_active ? "KILL-SWITCH ACTIVO (bloqueado)" : s.enabled ? "Habilitado" : "Deshabilitado"}
                      </div>
                    </div>
                    {writable && (
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handleUpdateQuota(s, !s.enabled)}
                          className="px-2 py-1 rounded bg-slate-800 text-slate-200"
                        >
                          {s.enabled ? "Deshabilitar" : "Habilitar"}
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handleKillSwitch(s)}
                          className={`px-2.5 py-1 rounded text-white ${s.kill_switch_active ? "bg-emerald-700" : "bg-rose-700"}`}
                        >
                          {s.kill_switch_active ? "Reactivar" : "Kill-Switch"}
                        </button>
                      </div>
                    )}
                  </div>
                  {writable && (
                    <div className="flex items-center gap-2 pt-1 border-t border-slate-800/80">
                      <label htmlFor={`quota-${s.server_id}`} className="text-slate-400">
                        Cuota (rpm):
                      </label>
                      <input
                        id={`quota-${s.server_id}`}
                        aria-label={`Cuota rpm ${s.server_id}`}
                        type="number"
                        min={1}
                        value={quotaDrafts[s.server_id] ?? s.rate_limit_rpm}
                        onChange={(e) =>
                          setQuotaDrafts((prev) => ({
                            ...prev,
                            [s.server_id]: Number(e.target.value) || 1,
                          }))
                        }
                        className="w-24 rounded bg-slate-900 border border-slate-700 px-2 py-1 text-xs"
                      />
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleUpdateQuota(s)}
                        className="px-2.5 py-1 rounded bg-cyan-700 hover:bg-cyan-600 text-white"
                      >
                        Guardar Cuota
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
