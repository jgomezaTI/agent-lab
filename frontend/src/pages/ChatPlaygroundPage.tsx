import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../api/client";
import { EmptyState } from "../components/EmptyState";
import { FormField } from "../components/FormField";
import type { NavTab } from "../components/Layout";
import type {
  ManualRecord,
  ProductRecord,
  RepositoryRecord,
  RoleName,
  WebChatResponse,
  WebSessionContext,
} from "../types/api";

interface ChatPlaygroundPageProps {
  session: WebSessionContext;
  onInspectTrace: (traceId: string) => void;
  onSelectTab?: (tab: NavTab) => void;
  initialProducts?: ProductRecord[];
}

export function ChatPlaygroundPage({
  session,
  onInspectTrace,
  onSelectTab,
  initialProducts,
}: ChatPlaygroundPageProps) {
  const defaultTenant = session.tenant_ids.find((t) => t !== "*") ?? "enaex_brasil";
  const [products, setProducts] = useState<ProductRecord[]>(initialProducts ?? []);
  const [manuals, setManuals] = useState<ManualRecord[]>([]);
  const [repos, setRepos] = useState<RepositoryRecord[]>([]);
  const [productId, setProductId] = useState(initialProducts?.[0]?.product_id ?? "masclientadmin");
  const [simulatedRole, setSimulatedRole] = useState<RoleName>("end_user");
  const [message, setMessage] = useState("");
  const [turns, setTurns] = useState<{ prompt: string; reply: WebChatResponse }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [showWidgetGuide, setShowWidgetGuide] = useState(false);

  useEffect(() => {
    void (async () => {
      const [p, m, r] = await Promise.allSettled([
        initialProducts ? Promise.resolve({ items: initialProducts }) : api.listProducts(),
        api.listManuals(),
        api.listRepositories(),
      ]);
      if (p.status === "fulfilled") {
        setProducts(p.value.items);
        if (p.value.items[0]) setProductId(p.value.items[0].product_id);
      }
      if (m.status === "fulfilled") setManuals(m.value.items);
      if (r.status === "fulfilled") setRepos(r.value.items);
    })();
  }, [initialProducts]);

  const productManualCount = manuals.filter(
    (m) => m.product_id === productId && m.status === "published",
  ).length;
  const productRepoCount = repos.filter((r) => r.product_id === productId).length;

  async function sendTurn(text: string, confirmationToken?: string) {
    setError(null);
    setSending(true);
    try {
      const reply = await api.chatTurn({
        tenant_id: defaultTenant,
        product_id: productId,
        message: text,
        channel: "web_playground",
        simulated_role: simulatedRole,
        confirmation_token: confirmationToken,
      });
      setTurns((prev) => [...prev, { prompt: text, reply }]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Error enviando consulta");
    } finally {
      setSending(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!message.trim()) return;
    const text = message.trim();
    setMessage("");
    await sendTurn(text);
  }

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">Chat Playground & Widget masclientadmin</h1>
          <p className="text-xs text-slate-400 mt-1">
            Prueba preguntas documentales con citas verificadas, confirmaciones asistidas, encolado automático de cambios de código y trazabilidad por <code className="font-mono text-cyan-300">trace_id</code>.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowWidgetGuide((prev) => !prev)}
          className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-cyan-300"
        >
          {showWidgetGuide ? "Ocultar guía de widget" : "Ver cómo conectar widget masclientadmin"}
        </button>
      </div>

      {showWidgetGuide && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-2 text-xs text-slate-300">
          <div className="font-semibold text-white">Integración con `/local/masclientadmin/chat/host/proxy/chat.php`</div>
          <p className="text-[11px] text-slate-400">
            1) Guarda tu secreto compartido en Vault como <code className="font-mono text-cyan-300">secret://{defaultTenant}/widget_proxy_secret</code>. 2) El proxy PHP reenvía la consulta a <code className="font-mono text-cyan-300">POST /api/v1/chat</code> enviando estas cabeceras (AgentLab fuerza rol <code className="font-mono">end_user</code> server-side):
          </p>
          <pre className="rounded bg-slate-950 border border-slate-800 p-3 font-mono text-[11px] overflow-x-auto text-slate-200">
{`POST /api/v1/chat
X-AgentLab-Widget-Secret: <valor almacenado en Vault>
X-AgentLab-Tenant-Id: ${defaultTenant}
X-AgentLab-Product-Id: ${productId}
X-AgentLab-Widget-User: <user_id_moodle>
Content-Type: application/json

{"product_id":"${productId}","message":"¿Cómo exporto el reporte?","channel":"masclientadmin_widget"}`}
          </pre>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
        <FormField
          id="chat-product"
          label="Producto a probar"
          required
          helper="El asistente buscará manuales y repositorios vinculados exclusivamente a este producto."
        >
          {products.length > 0 ? (
            <select
              id="chat-product"
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
              className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs"
            >
              {products.map((p) => (
                <option key={p.product_id} value={p.product_id}>
                  {p.display_name} ({p.product_id})
                </option>
              ))}
            </select>
          ) : (
            <input
              id="chat-product"
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
              placeholder="masclientadmin"
              className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs font-mono"
            />
          )}
        </FormField>

        <FormField
          id="chat-sim-role"
          label="Rol simulado en Playground"
          helper="Acotado siempre a un nivel igual o menor a tu rol real (nunca permite escalar privilegios)."
        >
          <select
            id="chat-sim-role"
            value={simulatedRole}
            onChange={(e) => setSimulatedRole(e.target.value as RoleName)}
            className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs"
          >
            <option value="end_user">end_user (usuario final · solo documentos public/internal)</option>
            <option value="operator">operator (operador · acceso ampliado según techo)</option>
            <option value="customer_admin">customer_admin (administrador de tenant)</option>
          </select>
        </FormField>
      </div>

      {(productManualCount === 0 || productRepoCount === 0) && (
        <div role="note" className="rounded-lg bg-amber-950/40 border border-amber-700/50 p-3 text-xs text-amber-200 flex items-center justify-between flex-wrap gap-2">
          <span>
            Contexto de <code className="font-mono">{productId}</code>:{" "}
            {productManualCount === 0 ? "sin manuales publicados todavía" : `${productManualCount} manual(es) publicado(s)`} ·{" "}
            {productRepoCount === 0 ? "sin repositorio Git enlazado" : `${productRepoCount} repo(s) enlazado(s)`}.
          </span>
          {onSelectTab && (
            <div className="flex gap-2">
              {productManualCount === 0 && (
                <button
                  type="button"
                  onClick={() => onSelectTab("manuals_mcp")}
                  className="px-2.5 py-1 rounded bg-amber-700 text-white"
                >
                  Subir Manual
                </button>
              )}
              {productRepoCount === 0 && (
                <button
                  type="button"
                  onClick={() => onSelectTab("repos")}
                  className="px-2.5 py-1 rounded bg-slate-800 text-amber-200"
                >
                  Enlazar Repo
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {error && (
        <div role="alert" className="rounded bg-rose-950/60 border border-rose-700 p-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      <div className="space-y-3">
        {turns.length === 0 ? (
          <EmptyState
            title="Conversación lista para probar"
            description="Pregunta por una regla de un manual cargado, prueba una acción asistida ('designar supervisor...') o solicita un cambio de código ('agregar una nueva columna al reporte...')."
          />
        ) : (
          turns.map((t, idx) => (
            <div key={idx} className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-2 text-xs">
              <div className="text-slate-400">Usuario: {t.prompt}</div>
              <div className="text-slate-100 whitespace-pre-wrap">{t.reply.answer}</div>
              {t.reply.citations.length > 0 && (
                <div className="rounded bg-slate-950 border border-slate-800 p-2.5 space-y-1">
                  <div className="text-cyan-400 font-medium">Citas verificadas:</div>
                  {t.reply.citations.map((c, i) => (
                    <div key={i} className="text-slate-300">
                      [{c.document_id} v{c.version} · {c.section}] {c.excerpt}
                    </div>
                  ))}
                </div>
              )}
              {t.reply.change_request_id && onSelectTab && (
                <div>
                  <button
                    type="button"
                    onClick={() => onSelectTab("changes")}
                    className="px-3 py-1 rounded bg-cyan-800 hover:bg-cyan-700 text-white"
                  >
                    Ver solicitud {t.reply.change_request_id} en Bandeja de Cambios →
                  </button>
                </div>
              )}
              {t.reply.pending_confirmation && (
                <button
                  type="button"
                  disabled={sending}
                  onClick={() =>
                    void sendTurn("Confirmado desde Playground", t.reply.pending_confirmation?.confirmation_token)
                  }
                  className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white"
                >
                  Confirmar operación asistida
                </button>
              )}
              <div className="flex items-center gap-3 text-slate-400 pt-1 flex-wrap">
                <span>Estado: {t.reply.status}</span>
                <span>Costo: ${t.reply.estimated_cost_usd.toFixed(4)}</span>
                <button
                  type="button"
                  onClick={() => onInspectTrace(t.reply.trace_id)}
                  className="font-mono text-cyan-400 underline"
                >
                  Ver trace {t.reply.trace_id} en Auditoría
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          aria-label="Mensaje para el asistente"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Pregunta sobre un manual o solicita una mejora de producto..."
          className="flex-1 rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
        />
        <button
          type="submit"
          disabled={sending}
          className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-medium text-white"
        >
          {sending ? "Enviando..." : "Enviar"}
        </button>
      </form>
    </div>
  );
}
