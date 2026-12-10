import { useState, type FormEvent } from "react";
import { api, ApiError } from "../api/client";
import type { RoleName, WebChatResponse, WebSessionContext } from "../types/api";

interface ChatPlaygroundPageProps {
  session: WebSessionContext;
  onInspectTrace: (traceId: string) => void;
}

export function ChatPlaygroundPage({ session, onInspectTrace }: ChatPlaygroundPageProps) {
  const defaultTenant = session.tenant_ids.find((t) => t !== "*") ?? "enaex_brasil";
  const [productId, setProductId] = useState("masclientadmin");
  const [simulatedRole, setSimulatedRole] = useState<RoleName>("end_user");
  const [message, setMessage] = useState("");
  const [turns, setTurns] = useState<{ prompt: string; reply: WebChatResponse }[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function sendTurn(text: string, confirmationToken?: string) {
    setError(null);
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
      <div>
        <h1 className="text-2xl font-semibold text-white">Chat Playground & Vista Previa Widget `masclientadmin`</h1>
        <p className="text-xs text-slate-400 mt-1">
          Prueba respuestas con citas verificadas, confirmaciones asistidas, encolado de cambios de código y trazabilidad por `trace_id`.
        </p>
      </div>

      <div className="flex flex-wrap gap-3 text-xs">
        <input
          value={productId}
          onChange={(e) => setProductId(e.target.value)}
          placeholder="product_id"
          className="rounded bg-slate-900 border border-slate-700 px-3 py-1.5"
        />
        <select
          value={simulatedRole}
          onChange={(e) => setSimulatedRole(e.target.value as RoleName)}
          className="rounded bg-slate-900 border border-slate-700 px-3 py-1.5"
        >
          <option value="end_user">Simular rol: end_user</option>
          <option value="operator">Simular rol: operator</option>
          <option value="customer_admin">Simular rol: customer_admin</option>
        </select>
      </div>

      {error && (
        <div role="alert" className="rounded bg-rose-950/60 border border-rose-700 p-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      <div className="space-y-3">
        {turns.map((t, idx) => (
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
            {t.reply.pending_confirmation && (
              <button
                type="button"
                onClick={() => void sendTurn("Confirmado desde Playground", t.reply.pending_confirmation?.confirmation_token)}
                className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white"
              >
                Confirmar operación asistida
              </button>
            )}
            <div className="flex items-center gap-3 text-slate-400 pt-1">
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
        ))}
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Pregunta sobre un manual o solicita una mejora de producto..."
          className="flex-1 rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white"
        />
        <button type="submit" className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-medium text-white">
          Enviar
        </button>
      </form>
    </div>
  );
}
