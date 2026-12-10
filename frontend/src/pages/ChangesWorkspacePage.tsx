import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../api/client";
import { ChangeStageStepper } from "../components/ChangeStageStepper";
import { DiffViewer } from "../components/DiffViewer";
import { EmptyState } from "../components/EmptyState";
import { FormField } from "../components/FormField";
import { FrontReviewGallery } from "../components/FrontReviewGallery";
import type { NavTab } from "../components/Layout";
import type {
  EnrichedChangeItem,
  ProductRecord,
  RepositoryRecord,
  WebSessionContext,
} from "../types/api";

interface ChangesWorkspacePageProps {
  session: WebSessionContext;
  initialItems?: EnrichedChangeItem[];
  initialProducts?: ProductRecord[];
  initialRepos?: RepositoryRecord[];
  adapterMode?: "live" | "offline_deterministic";
  onSelectTab?: (tab: NavTab) => void;
}

export function ChangesWorkspacePage({
  session,
  initialItems,
  initialProducts,
  initialRepos,
  adapterMode = "offline_deterministic",
  onSelectTab,
}: ChangesWorkspacePageProps) {
  const defaultTenant = session.tenant_ids.find((t) => t !== "*") ?? "enaex_brasil";
  const [items, setItems] = useState<EnrichedChangeItem[]>(initialItems ?? []);
  const [products, setProducts] = useState<ProductRecord[]>(initialProducts ?? []);
  const [repos, setRepos] = useState<RepositoryRecord[]>(initialRepos ?? []);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialItems?.[0]?.change_request.request_id ?? null,
  );
  const [targetProductId, setTargetProductId] = useState(initialProducts?.[0]?.product_id ?? "");
  const [targetRepoId, setTargetRepoId] = useState(initialRepos?.[0]?.repo_id ?? "");
  const [newMessage, setNewMessage] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [rationale, setRationale] = useState("Verificado en desarrollo y FrontReviewer aprobado.");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const matchingRepos = repos.filter((r) => !targetProductId || r.product_id === targetProductId);

  async function refresh() {
    const [chg, prod, rep] = await Promise.allSettled([
      api.listChanges(),
      initialProducts ? Promise.resolve({ items: initialProducts }) : api.listProducts(),
      initialRepos ? Promise.resolve({ items: initialRepos }) : api.listRepositories(),
    ]);
    if (chg.status === "fulfilled") {
      setItems(chg.value.items);
      if (!selectedId && chg.value.items[0]) {
        setSelectedId(chg.value.items[0].change_request.request_id);
      }
    }
    if (prod.status === "fulfilled") {
      setProducts(prod.value.items);
      if (!targetProductId && prod.value.items[0]) {
        setTargetProductId(prod.value.items[0].product_id);
      }
    }
    if (rep.status === "fulfilled") {
      setRepos(rep.value.items);
      if (!targetRepoId && rep.value.items[0]) {
        setTargetRepoId(rep.value.items[0].repo_id);
      }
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

  const hasRevision = Boolean(latestRev && latestRev.status === "ready_for_pr");
  const isDevDeployed = selected?.latest_deployment?.status === "deployed";
  const hasApproverRole = session.roles.some((r) => r === "approver" || r === "platform_admin");
  const isSelfApproval = selected ? selected.change_request.requested_by === session.actor_id : false;
  const canPromoteMaster = Boolean(
    masterPr && masterPr.status === "open" && hasApproverRole && !isSelfApproval,
  );

  async function runAction(actionKey: string, fn: () => Promise<unknown>, okText: string) {
    setFeedback(null);
    setBusyAction(actionKey);
    try {
      await fn();
      setFeedback(okText);
      if (!initialItems) await refresh();
    } catch (err) {
      setFeedback(err instanceof ApiError ? `Error (${err.status}): ${err.message}` : "Error ejecutando acción");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreateChange(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!targetProductId) {
      setFormError("Selecciona un Producto con repositorio enlazado antes de crear una solicitud.");
      return;
    }
    if (newMessage.trim().length < 5) {
      setFormError("Describe el cambio con al menos 5 caracteres (qué pantalla, reporte o lógica modificar).");
      return;
    }
    await runAction(
      "create",
      async () => {
        await api.createChange({
          tenant_id: defaultTenant,
          product_id: targetProductId,
          repo_id: targetRepoId || undefined,
          message: newMessage.trim(),
        });
        setNewMessage("");
      },
      "Solicitud de cambio creada. Ahora puedes ejecutar el paso '1. Generar Parche'.",
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">Bandeja de Cambios, Diffs, FrontReviewer & 4-Eyes</h1>
          <p className="text-xs text-slate-400 mt-1">
            Flujo gobernado: Solicitud → Parche + Nivel 1 → `/gitPull` en desarrollo → Verificación & FrontReviewer → PR `testing` → Promoción 4-Eyes a `master`.
          </p>
        </div>
        <span
          className={`px-2.5 py-1 rounded text-xs border ${
            adapterMode === "live"
              ? "border-emerald-700/60 bg-emerald-950/40 text-emerald-300"
              : "border-amber-700/50 bg-amber-950/30 text-amber-200"
          }`}
        >
          {adapterMode === "live" ? "Motor Live (GitHub + LiteLLM)" : "Motor Sandbox Offline"}
        </span>
      </div>

      {feedback && (
        <div role="status" className="rounded-lg bg-slate-900 border border-cyan-700/50 p-3 text-xs text-cyan-200">
          {feedback}
        </div>
      )}

      <form onSubmit={handleCreateChange} noValidate className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <FormField
            id="chg-product"
            label="Producto destino"
            required
            helper="Producto cuyo repositorio recibirá la rama feature."
          >
            <select
              id="chg-product"
              value={targetProductId}
              onChange={(e) => {
                const nextPid = e.target.value;
                setTargetProductId(nextPid);
                const firstRepo = repos.find((r) => r.product_id === nextPid);
                setTargetRepoId(firstRepo?.repo_id ?? "");
              }}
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
            id="chg-repo"
            label="Repositorio Git vinculado"
            helper="Se selecciona automáticamente si el producto tiene un repositorio configurado."
          >
            <select
              id="chg-repo"
              value={targetRepoId}
              onChange={(e) => setTargetRepoId(e.target.value)}
              className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs font-mono"
            >
              <option value="">(Automático del producto)</option>
              {matchingRepos.map((r) => (
                <option key={r.repo_id} value={r.repo_id}>
                  {r.repo_id} ({r.testing_branch} → {r.production_branch})
                </option>
              ))}
            </select>
          </FormField>
        </div>

        <FormField
          id="chg-message"
          label="Descripción del cambio solicitado"
          required
          helper="Indica claramente qué funcionalidad, columna o ajuste visual necesitas; el agente propondrá un parche acotado a allowed_paths."
          example="Agregar columna de estado de avance al reporte principal"
          error={formError}
        >
          <div className="flex gap-2">
            <input
              id="chg-message"
              value={newMessage}
              onChange={(e) => setNewMessage(e.target.value)}
              placeholder="Describe el cambio de código requerido en el producto..."
              className="flex-1 rounded bg-slate-950 border border-slate-700 px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={busyAction !== null}
              className="px-4 py-2 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-medium text-white shrink-0"
            >
              {busyAction === "create" ? "Creando..." : "Crear Solicitud"}
            </button>
          </div>
        </FormField>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="space-y-2">
          {items.length === 0 ? (
            <EmptyState
              title="Sin solicitudes de cambio"
              description="Crea una solicitud arriba o pide una mejora funcional desde el Chat Playground para iniciar el flujo gobernado."
              actionLabel={repos.length === 0 && onSelectTab ? "Enlazar Repositorio" : undefined}
              onAction={repos.length === 0 && onSelectTab ? () => onSelectTab("repos") : undefined}
            />
          ) : (
            items.map((item) => (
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
                  {item.change_request.product_id} · Solicitante: {item.change_request.requested_by} · {item.change_request.status}
                </div>
              </button>
            ))
          )}
        </div>

        <div className="lg:col-span-2 space-y-4">
          {selected ? (
            <>
              <ChangeStageStepper item={selected} />

              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold text-white">{selected.change_request.summary}</h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Producto: <span className="font-mono text-slate-200">{selected.change_request.product_id}</span> · Rama:{" "}
                      <span className="font-mono">{selected.change_request.suggested_feature_branch}</span> · Solicitante:{" "}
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
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runAction(
                        "run",
                        () => api.runChange(selected.change_request.request_id, selected.change_request.tenant_id),
                        "Motor CodeChangeEngine ejecutado.",
                      )
                    }
                    className={`px-3 py-1.5 rounded text-white disabled:opacity-40 ${
                      !hasRevision ? "bg-cyan-600 hover:bg-cyan-500 font-medium" : "bg-slate-800 hover:bg-slate-700"
                    }`}
                  >
                    {busyAction === "run" ? "Generando..." : "1. Generar Parche"}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null || !hasRevision}
                    title={!hasRevision ? "Primero ejecuta '1. Generar Parche'" : undefined}
                    onClick={() =>
                      void runAction(
                        "deploy",
                        () => api.deployChangeDev(selected.change_request.request_id, selected.change_request.tenant_id),
                        "Desplegado en desarrollo (/gitPull).",
                      )
                    }
                    className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-white"
                  >
                    {busyAction === "deploy" ? "Desplegando..." : "2. Cargar en Dev (/gitPull)"}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null || !isDevDeployed}
                    title={!isDevDeployed ? "Disponible tras desplegar la rama en desarrollo (/gitPull)" : undefined}
                    onClick={() =>
                      void runAction(
                        "verify",
                        () => api.verifyChangeDev(selected.change_request.request_id, selected.change_request.tenant_id),
                        "Verificación funcional ejecutada.",
                      )
                    }
                    className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-white"
                  >
                    {busyAction === "verify" ? "Verificando..." : "3. Verificar Dev"}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null || !isDevDeployed}
                    title={!isDevDeployed ? "Disponible tras desplegar la rama en desarrollo (/gitPull)" : undefined}
                    onClick={() =>
                      void runAction(
                        "front",
                        () => api.runFrontReview(selected.change_request.request_id, selected.change_request.tenant_id),
                        "FrontReviewer ejecutado.",
                      )
                    }
                    className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-white"
                  >
                    {busyAction === "front" ? "Revisando UI..." : "4. FrontReviewer"}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null || !hasRevision}
                    title={!hasRevision ? "Primero genera y valida el parche" : undefined}
                    onClick={() =>
                      void runAction(
                        "open-pr",
                        () => api.openTestingPr(selected.change_request.request_id, selected.change_request.tenant_id),
                        "PR hacia testing abierto.",
                      )
                    }
                    className="px-3 py-1.5 rounded bg-cyan-700 hover:bg-cyan-600 disabled:opacity-40 disabled:cursor-not-allowed text-white"
                  >
                    {busyAction === "open-pr" ? "Abriendo PR..." : "5. Abrir PR testing"}
                  </button>
                  {testingPr && testingPr.status === "open" && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void runAction(
                          "merge-testing",
                          () => api.mergeTestingPr(testingPr.pr_record_id, selected.change_request.tenant_id),
                          "PR mergeado en testing.",
                        )
                      }
                      className="px-3 py-1.5 rounded bg-indigo-700 hover:bg-indigo-600 disabled:opacity-40 text-white"
                    >
                      6. Mergear testing
                    </button>
                  )}
                  {testingPr && testingPr.status === "merged" && !masterPr && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void runAction(
                          "open-promo",
                          () => api.openPromotionPr(testingPr.pr_record_id, selected.change_request.tenant_id),
                          "PR de promoción a master abierto.",
                        )
                      }
                      className="px-3 py-1.5 rounded bg-indigo-700 hover:bg-indigo-600 disabled:opacity-40 text-white"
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
                        disabled={busyAction !== null}
                        onClick={() =>
                          void runAction(
                            "confirm-manual",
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
                    <span className="font-mono text-slate-400">SHA exacto (anti-TOCTOU): {masterPr.head_sha}</span>
                  </div>

                  <FormField
                    id="master-rationale"
                    label="Justificación de aprobación / rechazo"
                    required
                    helper="Queda registrada de forma inmutable en la tabla de decisiones de promoción y en Auditoría v1.1.0."
                  >
                    <input
                      id="master-rationale"
                      aria-label="Justificación de aprobación"
                      value={rationale}
                      onChange={(e) => setRationale(e.target.value)}
                      className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs"
                    />
                  </FormField>

                  {isSelfApproval && (
                    <div
                      role="note"
                      className="rounded bg-amber-950/60 border border-amber-700/60 p-2.5 text-xs text-amber-200"
                    >
                      Auto-aprobación bloqueada (4-eyes): el solicitante ({selected.change_request.requested_by}) no puede aprobar su propia promoción a master.
                    </div>
                  )}

                  {!hasApproverRole && !isSelfApproval && (
                    <div
                      role="note"
                      className="rounded bg-slate-800/80 border border-slate-700 p-2.5 text-xs text-slate-300"
                    >
                      Se requiere rol <span className="font-mono text-cyan-300">approver</span> o{" "}
                      <span className="font-mono text-cyan-300">platform_admin</span> para promover a master.
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 text-xs">
                    <button
                      type="button"
                      disabled={!canPromoteMaster || busyAction !== null}
                      onClick={() =>
                        void runAction(
                          "promote",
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
                      disabled={!canPromoteMaster || busyAction !== null}
                      onClick={() =>
                        void runAction(
                          "reject",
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
                        disabled={busyAction !== null}
                        onClick={() =>
                          void runAction(
                            "rollback",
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
            <EmptyState
              title="Ninguna solicitud seleccionada"
              description="Selecciona una solicitud de la columna izquierda o crea una nueva para inspeccionar su progreso por etapas, diff escapado y revisión FrontReviewer."
            />
          )}
        </div>
      </div>
    </div>
  );
}
