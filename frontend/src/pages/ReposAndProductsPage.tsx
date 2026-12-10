import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../api/client";
import type { ProductRecord, RepositoryRecord, WebSessionContext } from "../types/api";

interface ReposAndProductsPageProps {
  session: WebSessionContext;
  initialRepos?: RepositoryRecord[];
}

export function ReposAndProductsPage({ session, initialRepos }: ReposAndProductsPageProps) {
  const defaultTenant = session.tenant_ids.find((t) => t !== "*") ?? "enaex_brasil";
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [repos, setRepos] = useState<RepositoryRecord[]>(initialRepos ?? []);
  const [message, setMessage] = useState<string | null>(null);
  const [conflictAlert, setConflictAlert] = useState<string | null>(null);

  const [productId, setProductId] = useState("masclientadmin");
  const [displayName, setDisplayName] = useState("MAS Client Admin");
  const [repoId, setRepoId] = useState("repo_masclientadmin");
  const [repoUrl, setRepoUrl] = useState("https://github.com/MAS-Consultores/masclientadmin.git");
  const [allowedPaths, setAllowedPaths] = useState("src/**,templates/**");
  const [vaultRef, setVaultRef] = useState(`secret://${defaultTenant}/github_token`);
  const [devUrl, setDevUrl] = useState("https://demo.masclientadmin.grupomasconsultores.cl");
  const [devMode, setDevMode] = useState<"auto_http" | "manual_assisted">("auto_http");
  const [reviewRoutes, setReviewRoutes] = useState("/local/masclientadmin/index.php");

  // Inline repo editor state
  const [editingRepoId, setEditingRepoId] = useState<string | null>(null);
  const [editAllowedPaths, setEditAllowedPaths] = useState("");
  const [editDevMode, setEditDevMode] = useState<"auto_http" | "manual_assisted">("auto_http");

  async function refresh() {
    const [p, r] = await Promise.all([api.listProducts(), api.listRepositories()]);
    setProducts(p.items);
    setRepos(r.items);
  }

  useEffect(() => {
    if (!initialRepos) {
      void refresh().catch(() => {});
    }
  }, [initialRepos]);

  async function handleCreateProduct(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    setConflictAlert(null);
    try {
      await api.createProduct({
        tenant_id: defaultTenant,
        product_id: productId,
        display_name: displayName,
        description: "Registrado desde AgentLab Web Console",
      });
      setMessage(`Producto '${productId}' creado.`);
      await refresh();
    } catch (err) {
      setMessage(err instanceof ApiError ? err.message : "Error creando producto");
    }
  }

  async function handleCreateRepo(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    setConflictAlert(null);
    try {
      await api.createRepository({
        tenant_id: defaultTenant,
        product_id: productId,
        repo_id: repoId,
        repo_url: repoUrl,
        production_branch: "master",
        testing_branch: "testing",
        allowed_paths: allowedPaths.split(",").map((s) => s.trim()).filter(Boolean),
        vault_token_ref: vaultRef,
        languages: ["php", "typescript"],
        verification_profile: "php_moodle",
        dev_server_base_url: devUrl || null,
        dev_git_pull_mode: devMode,
        review_routes: reviewRoutes.split(",").map((s) => s.trim()).filter(Boolean),
      });
      setMessage(`Repositorio '${repoId}' registrado con protección master/testing.`);
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setConflictAlert("Conflicto de concurrencia (409): recarga antes de sobrescribir.");
      } else {
        setMessage(err instanceof ApiError ? err.message : "Error registrando repositorio");
      }
    }
  }

  function startEdit(repo: RepositoryRecord) {
    setEditingRepoId(repo.repo_id);
    setEditAllowedPaths(repo.allowed_paths.join(", "));
    setEditDevMode(repo.dev_git_pull_mode);
    setConflictAlert(null);
  }

  async function handleSaveEdit(repo: RepositoryRecord) {
    setMessage(null);
    setConflictAlert(null);
    try {
      await api.updateRepository(repo.repo_id, {
        tenant_id: repo.tenant_id,
        product_id: repo.product_id,
        expected_version_token: repo.version_token,
        allowed_paths: editAllowedPaths.split(",").map((s) => s.trim()).filter(Boolean),
        dev_git_pull_mode: editDevMode,
      });
      setEditingRepoId(null);
      setMessage(`Repositorio '${repo.repo_id}' actualizado con concurrencia optimista.`);
      if (!initialRepos) await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setConflictAlert(
          "Conflicto de concurrencia (409): la configuración cambió en otra sesión. Recarga antes de sobrescribir.",
        );
      } else {
        setMessage(err instanceof ApiError ? err.message : "Error actualizando repositorio");
      }
    }
  }

  async function handleScan(repo: RepositoryRecord) {
    setMessage(null);
    const res = await api.scanRepository(repo.repo_id, repo.tenant_id, repo.product_id);
    setMessage(res.ok ? `Escaneo AST completado (${res.base_commit_sha}).` : res.detail ?? "Escaneo fallido");
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold text-white">Productos & Repositorios Git</h1>
      {conflictAlert && (
        <div role="alert" className="rounded-lg bg-amber-950/70 border border-amber-600 p-3 text-xs text-amber-200 flex items-center justify-between gap-2">
          <span>{conflictAlert}</span>
          <button
            type="button"
            onClick={() => void refresh().then(() => setConflictAlert(null))}
            className="px-2.5 py-1 rounded bg-amber-700 text-white shrink-0"
          >
            Recargar
          </button>
        </div>
      )}
      {message && (
        <div className="rounded-lg bg-slate-900 border border-cyan-700/50 p-3 text-xs text-cyan-200">
          {message}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleCreateProduct} className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">Registrar Producto</h2>
          <input
            value={productId}
            onChange={(e) => setProductId(e.target.value)}
            placeholder="product_id"
            className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-2 text-sm"
          />
          <input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Nombre visible"
            className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-2 text-sm"
          />
          <button type="submit" className="px-4 py-2 rounded bg-cyan-600 hover:bg-cyan-500 text-xs font-medium text-white">
            Guardar Producto
          </button>
          <div className="pt-2 space-y-1 text-xs text-slate-300">
            {products.map((p) => (
              <div key={`${p.tenant_id}:${p.product_id}`} className="flex justify-between border-t border-slate-800 pt-1">
                <span>{p.display_name} ({p.product_id})</span>
                <span className="text-emerald-400">{p.status}</span>
              </div>
            ))}
          </div>
        </form>

        <form onSubmit={handleCreateRepo} className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">Registrar Repositorio Git (master / testing + /gitPull)</h2>
          <div className="grid grid-cols-2 gap-2">
            <input value={repoId} onChange={(e) => setRepoId(e.target.value)} placeholder="repo_id" className="rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs" />
            <input value={vaultRef} onChange={(e) => setVaultRef(e.target.value)} placeholder="secret://tenant/key" className="rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs" />
          </div>
          <input value={repoUrl} onChange={(e) => setRepoUrl(e.target.value)} placeholder="URL HTTPS Git" className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs" />
          <input value={allowedPaths} onChange={(e) => setAllowedPaths(e.target.value)} placeholder="allowed_paths separados por coma" className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs" />
          <div className="grid grid-cols-2 gap-2">
            <input value={devUrl} onChange={(e) => setDevUrl(e.target.value)} placeholder="https://demo.<prod>..." className="rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs" />
            <select value={devMode} onChange={(e) => setDevMode(e.target.value as "auto_http" | "manual_assisted")} className="rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs">
              <option value="auto_http">/gitPull automático (auto_http)</option>
              <option value="manual_assisted">/gitPull asistido (manual_assisted)</option>
            </select>
          </div>
          <input value={reviewRoutes} onChange={(e) => setReviewRoutes(e.target.value)} placeholder="Rutas FrontReviewer (coma)" className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs" />
          <button type="submit" className="px-4 py-2 rounded bg-cyan-600 hover:bg-cyan-500 text-xs font-medium text-white">
            Registrar Repositorio
          </button>
        </form>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
        <h2 className="text-sm font-semibold text-white">Repositorios Configurados ({repos.length})</h2>
        {repos.map((r) => (
          <div key={r.repo_id} className="rounded-lg border border-slate-800 bg-slate-950 p-3 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <div className="font-semibold text-cyan-300">{r.repo_id} · {r.product_id}</div>
                <div className="text-slate-400">{r.repo_url} · Protegidas: {r.production_branch}/{r.testing_branch}</div>
                <div className="text-slate-500">allowed_paths: {r.allowed_paths.join(", ")} · Dev: {r.dev_server_base_url ?? "N/A"} ({r.dev_git_pull_mode})</div>
              </div>
              <div className="flex gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => startEdit(r)}
                  className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-cyan-300"
                >
                  Editar Rutas
                </button>
                <button
                  type="button"
                  onClick={() => void handleScan(r)}
                  className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                >
                  Probar Escaneo AST
                </button>
              </div>
            </div>
            {editingRepoId === r.repo_id && (
              <div className="pt-2 border-t border-slate-800 flex flex-wrap gap-2 items-center">
                <input
                  aria-label="Editar allowed_paths"
                  value={editAllowedPaths}
                  onChange={(e) => setEditAllowedPaths(e.target.value)}
                  className="flex-1 rounded bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs"
                />
                <select
                  aria-label="Editar modo gitPull"
                  value={editDevMode}
                  onChange={(e) => setEditDevMode(e.target.value as "auto_http" | "manual_assisted")}
                  className="rounded bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs"
                >
                  <option value="auto_http">auto_http</option>
                  <option value="manual_assisted">manual_assisted</option>
                </select>
                <button
                  type="button"
                  onClick={() => void handleSaveEdit(r)}
                  className="px-3 py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 text-white"
                >
                  Guardar Cambios
                </button>
                <button
                  type="button"
                  onClick={() => setEditingRepoId(null)}
                  className="px-3 py-1.5 rounded bg-slate-800 text-slate-300"
                >
                  Cancelar
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
