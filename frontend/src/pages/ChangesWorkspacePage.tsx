import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../api/client";
import { DiffViewer } from "../components/DiffViewer";
import { FrontReviewGallery } from "../components/FrontReviewGallery";
import type { EnrichedChangeItem, WebSessionContext } from "../types/api";

interface ChangesWorkspacePageProps {
  session: WebSessionContext;
  initialItems?: EnrichedChangeItem[];
}

export function ChangesWorkspacePage({ session, initialItems }: ChangesWorkspacePageProps) {
  const defaultTenant = session.tenant_ids.find((t) => t !== "*") ?? "enaex_brasil";
  const [items, setItems] = useState<EnrichedChangeItem[]>(initialItems ?? []);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialItems?.[0]?.change_request.request_id ?? null,
  );
  const [newMessage, setNewMessage] = useState("");
  const [rationale, setRationale] = useState("Verificado en desarrollo y FrontReviewer aprobado.");
  const [feedback, setFeedback] = useState<string | null>(null);

  async function refresh() {
    const res = await api.listChanges();
    setItems(res.items);
    if (!selectedId && res.items[0]) {
      setSelectedId(res.items[0].change_request.request_id);
    }
  }

  useEffect(() => {
    if (!initialItems) {
      void refresh().catch(() => {});
    }
  }, [initialItems]);

  const selected = items.find((i) => i.change_request.request_id === selectedId) ?? items[0] ?? null;
  const latestRev = selected?.revisions[selected.revisions.length - 1] ?? null;
  const masterPr = selected?.pull_requests.find((p) => p.target_branch === "master") ?? null;
  const testingPr = selected?.pull_requests.find((p) => p.target_branch === "testing") ?? null;

  const hasApproverRole = session.roles.some((r) => r === "approver" || r === "platform_admin");
  const isSelfApproval = selected ? selected.change_request.requested_by === session.actor_id : false;
  const canPromoteMaster = Boolean(masterPr && masterPr.status === "open" && hasApproverRole && !isSelfApproval);

  async function runAction(fn: () => Promise<unknown>, okText: string) {
    setFeedback(null);
    try {
      await fn();
      setFeedback(okText);
      if (!initialItems) await refresh();
    } catch (err) {
      setFeedback(err instanceof ApiError ? `Error (${err.status}): ${err.message}` : "Error ejecutando acción");
    }
  }

  async function handleCreateChange(e: FormEvent) {
    e.preventDefault();
    if (!newMessage.trim()) return;
    await runAction(async () => {
      await api.createChange({
        tenant_id: defaultTenant,
        product_id: "masclientadmin",
        message: newMessage.trim(),
      });
      setNewMessage("");
    }, "Solicitud de cambio creada.");
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Bandeja de Cambios, Diffs, FrontReviewer & 4-Eyes</h1>
        <p className="text-xs text-slate-400 mt-1">
          Flujo gobernado: Rama feature → /gitPull en desarrollo → FrontReviewer → PR testing → Promoción 4-Eyes a master.
        </p>
      </div>

      {feedback && (
        <div role="status" className="rounded-lg bg-slate-900 border border-cyan-700/50 p-3 text-xs text-cyan-200">
          {feedback}
        </div>
      )}

      <form onSubmit={handleCreateChange} className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 flex gap-3">
        <input
          value={newMessage}
          onChange={(e) => setNewMessage(e.target.value)}
          placeholder="Describe el cambio de código requerido en el producto..."
          className="flex-1 rounded bg-slate-950 border border-slate-700 px-3 py-2 text-xs"
        />
        <button type="submit" className="px-4 py-2 rounded bg-cyan-600 hover:bg-cyan-500 text-xs font-medium text-white">
          Crear Solicitud
        </button>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="space-y-2">
          {items.map((item) => (
            <button
              key={item.change_request.request_id}
              type="button"
              onClick={() => setSelectedId(item.change_request.request_id)}
              className={`w-full text-left rounded-lg border p-3 text-xs transition-colors ${
                selected?.change_request.request_id === item.change_request.request_id
                  ? "border-cyan-500 bg-cyan-950/30"
                  : "border-slate-800 bg-slate-900/60 hover:bg-slate-900"
              }`}
            >
              <div className="font-mono text-cyan-300">{item.change_request.request_id}</div>
              <div className="text-slate-200 font-medium mt-1 line-clamp-2">{item.change_request.summary}</div>
              <div className="text-slate-400 mt-1">
                Solicitante: {item.change_request.requested_by} · {item.change_request.status}
              </div>
            </button>
          ))}
        </div>

        <div className="lg:col-span-2 space-y-4">
          {selected ? (
            <>
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold text-white">{selected.change_request.summary}</h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Rama: <span className="font-mono">{selected.change_request.suggested_feature_branch}</span> · Solicitante:{" "}
                      <span className="font-mono">{selected.change_request.requested_by}</span>
                    </p>
                  </div>
                  {latestRev && (
                    <span className="text-xs font-mono text-emerald-300">
                      Costo LLM: ${latestRev.total_cost_usd.toFixed(4)}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(
                        () => api.runChange(selected.change_request.request_id, selected.change_request.tenant_id),
                        "Motor CodeChangeEngine ejecutado.",
                      )
                    }
                    className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-white"
                  >
                    1. Generar Parche
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(
                        () => api.deployChangeDev(selected.change_request.request_id, selected.change_request.tenant_id),
                        "Desplegado en desarrollo (/gitPull).",
                      )
                    }
                    className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-white"
                  >
                    2. Cargar en Dev (/gitPull)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(
                        () => api.verifyChangeDev(selected.change_request.request_id, selected.change_request.tenant_id),
                        "Verificación funcional ejecutada.",
                      )
                    }
                    className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-white"
                  >
                    3. Verificar Dev
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(
                        () => api.runFrontReview(selected.change_request.request_id, selected.change_request.tenant_id),
                        "FrontReviewer ejecutado.",
                      )
                    }
                    className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-white"
                  >
                    4. FrontReviewer
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(
                        () => api.openTestingPr(selected.change_request.request_id, selected.change_request.tenant_id),
                        "PR hacia testing abierto.",
                      )
                    }
                    className="px-3 py-1.5 rounded bg-cyan-700 hover:bg-cyan-600 text-white"
                  >
                    5. Abrir PR testing
                  </button>
                  {testingPr && testingPr.status === "open" && (
                    <button
                      type="button"
                      onClick={() =>
                        void runAction(
                          () => api.mergeTestingPr(testingPr.pr_record_id, selected.change_request.tenant_id),
                          "PR mergeado en testing.",
                        )
                      }
                      className="px-3 py-1.5 rounded bg-indigo-700 hover:bg-indigo-600 text-white"
                    >
                      6. Mergear testing
                    </button>
                  )}
                  {testingPr && testingPr.status === "merged" && !masterPr && (
                    <button
                      type="button"
                      onClick={() =>
                        void runAction(
                          () => api.openPromotionPr(testingPr.pr_record_id, selected.change_request.tenant_id),
                          "PR de promoción a master abierto.",
                        )
                      }
                      className="px-3 py-1.5 rounded bg-indigo-700 hover:bg-indigo-600 text-white"
                    >
                      7. Abrir PR master
                    </button>
                  )}
                </div>

                {selected.latest_deployment && (
                  <div className="text-xs text-slate-300 flex items-center flex-wrap gap-3">
                    <span>
                      Servidor Dev:{" "}
                      <a
                        href={selected.latest_deployment.dev_server_base_url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-cyan-400 underline"
                      >
                        {selected.latest_deployment.dev_server_base_url}
                      </a>{" "}
                      ({selected.latest_deployment.status})
                    </span>
                    {selected.latest_deployment.status === "awaiting_manual_pull" && (
                      <button
                        type="button"
                        onClick={() =>
                          void runAction(
                            () =>
                              api.confirmManualDevDeploy(
                                selected.change_request.request_id,
                                selected.latest_deployment!.deployment_id,
                                selected.change_request.tenant_id,
                              ),
                            "Despliegue manual /gitPull confirmado.",
                          )
                        }
                        className="px-2.5 py-1 rounded bg-amber-700 hover:bg-amber-600 text-white"
                      >
                        Confirmar /gitPull manual
                      </button>
                    )}
                  </div>
                )}
              </div>

              {latestRev && <DiffViewer unifiedDiff={latestRev.unified_diff} />}

              {selected.latest_front_review && (
                <FrontReviewGallery
                  report={selected.latest_front_review}
                  tenantId={selected.change_request.tenant_id}
                />
              )}

              {masterPr && (
                <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-white">
                      Promoción 4-Eyes a master · PR #{masterPr.pr_number} ({masterPr.status})
                    </span>
                    <span className="font-mono text-slate-400">SHA: {masterPr.head_sha}</span>
                  </div>

                  <input
                    aria-label="Justificación de aprobación"
                    value={rationale}
                    onChange={(e) => setRationale(e.target.value)}
                    className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs"
                  />

                  {isSelfApproval && (
                    <div
                      role="note"
                      className="rounded bg-amber-950/60 border border-amber-700/60 p-2.5 text-xs text-amber-200"
                    >
                      Auto-aprobación bloqueada (4-eyes): el solicitante ({selected.change_request.requested_by}) no puede aprobar su propia promoción a master.
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 text-xs">
                    <button
                      type="button"
                      disabled={!canPromoteMaster}
                      onClick={() =>
                        void runAction(
                          () =>
                            api.promotePullRequest(masterPr.pr_record_id, {
                              tenant_id: selected.change_request.tenant_id,
                              expected_head_sha: masterPr.head_sha,
                              rationale,
                            }),
                          "Promovido a master con éxito.",
                        )
                      }
                      className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium"
                    >
                      Promover a master
                    </button>
                    <button
                      type="button"
                      disabled={!canPromoteMaster}
                      onClick={() =>
                        void runAction(
                          () =>
                            api.rejectPullRequest(masterPr.pr_record_id, {
                              tenant_id: selected.change_request.tenant_id,
                              rationale,
                            }),
                          "Promoción rechazada.",
                        )
                      }
                      className="px-3 py-1.5 rounded bg-rose-700 hover:bg-rose-600 disabled:opacity-40 text-white"
                    >
                      Rechazar
                    </button>
                    {masterPr.status === "merged" && hasApproverRole && (
                      <button
                        type="button"
                        onClick={() =>
                          void runAction(
                            () =>
                              api.rollbackPullRequest(masterPr.pr_record_id, {
                                tenant_id: selected.change_request.tenant_id,
                                rationale,
                              }),
                            "Rollback git revert creado.",
                          )
                        }
                        className="px-3 py-1.5 rounded bg-amber-700 hover:bg-amber-600 text-white"
                      >
                        Rollback (git revert)
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-8 text-center text-xs text-slate-400">
              Selecciona o crea una solicitud de cambio para inspeccionar su diff y estado de gobernanza.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
