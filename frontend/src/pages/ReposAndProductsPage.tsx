import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../api/client";
import { EmptyState } from "../components/EmptyState";
import { FormField } from "../components/FormField";
import type { NavTab } from "../components/Layout";
import type {
  ProductRecord,
  RepositoryRecord,
  VaultSecretMetadata,
  WebSessionContext,
} from "../types/api";
import {
  canWriteConfig,
  validateHttpsGitUrl,
  validateOptionalHttpsUrl,
  validateProductId,
  validateRepoId,
  validateSecretRef,
} from "../utils/validation";

interface ReposAndProductsPageProps {
  session: WebSessionContext;
  onSelectTab?: (tab: NavTab) => void;
  initialRepos?: RepositoryRecord[];
  initialProducts?: ProductRecord[];
  initialSecrets?: VaultSecretMetadata[];
}

export function ReposAndProductsPage({
  session,
  onSelectTab,
  initialRepos,
  initialProducts,
  initialSecrets,
}: ReposAndProductsPageProps) {
  const defaultTenant = session.tenant_ids.find((t) => t !== "*") ?? "enaex_brasil";
  const writable = canWriteConfig(session);
  const [products, setProducts] = useState<ProductRecord[]>(initialProducts ?? []);
  const [repos, setRepos] = useState<RepositoryRecord[]>(initialRepos ?? []);
  const [vaultSecrets, setVaultSecrets] = useState<VaultSecretMetadata[]>(initialSecrets ?? []);
  const [message, setMessage] = useState<string | null>(null);
  const [conflictAlert, setConflictAlert] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Product form state
  const [productId, setProductId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [productDescription, setProductDescription] = useState("");
  const [productErrors, setProductErrors] = useState<Record<string, string>>({});

  // Repository form state (explicit relational link to selected product & active Vault secret)
  const [selectedProductId, setSelectedProductId] = useState(
    initialProducts?.[0]?.product_id ?? "",
  );
  const [repoId, setRepoId] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [productionBranch, setProductionBranch] = useState("master");
  const [testingBranch, setTestingBranch] = useState("testing");
  const [allowedPaths, setAllowedPaths] = useState("src/**,templates/**");
  const [forbiddenPaths, setForbiddenPaths] = useState(".env*,config.php");
  const [languages, setLanguages] = useState("php,typescript");
  const [verificationProfile, setVerificationProfile] = useState("php_moodle");
  const [vaultRef, setVaultRef] = useState(
    initialSecrets?.find((s) => s.configured)?.secret_ref ?? "",
  );
  const [devUrl, setDevUrl] = useState("");
  const [devMode, setDevMode] = useState<"auto_http" | "manual_assisted">("manual_assisted");
  const [reviewRoutes, setReviewRoutes] = useState("/local/masclientadmin/index.php");
  const [repoErrors, setRepoErrors] = useState<Record<string, string>>({});

  // Inline repo editor state
  const [editingRepoId, setEditingRepoId] = useState<string | null>(null);
  const [editAllowedPaths, setEditAllowedPaths] = useState("");
  const [editDevMode, setEditDevMode] = useState<"auto_http" | "manual_assisted">("auto_http");

  const activeSecrets = vaultSecrets.filter((s) => s.configured);
  const revokedSecrets = vaultSecrets.filter((s) => !s.configured);

  async function refresh() {
    const [p, r, v] = await Promise.allSettled([
      api.listProducts(),
      api.listRepositories(),
      api.listVaultSecrets(),
    ]);
    if (p.status === "fulfilled") {
      setProducts(p.value.items);
      if (!selectedProductId && p.value.items[0]) {
        setSelectedProductId(p.value.items[0].product_id);
      }
    }
    if (r.status === "fulfilled") setRepos(r.value.items);
    if (v.status === "fulfilled") {
      setVaultSecrets(v.value.items);
      const firstActive = v.value.items.find((s) => s.configured);
      if (!vaultRef && firstActive) {
        setVaultRef(firstActive.secret_ref);
      }
    }
  }

  useEffect(() => {
    if (!initialRepos && !initialProducts && !initialSecrets) {
      void refresh().catch(() => {});
    }
  }, [initialRepos, initialProducts, initialSecrets]);

  async function handleCreateProduct(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    setConflictAlert(null);
    const errors: Record<string, string> = {};
    const pidErr = validateProductId(productId);
    if (pidErr) errors.productId = pidErr;
    if (!displayName.trim()) errors.displayName = "El nombre visible del producto es obligatorio.";
    setProductErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSubmitting(true);
    try {
      await api.createProduct({
        tenant_id: defaultTenant,
        product_id: productId.trim(),
        display_name: displayName.trim(),
        description: productDescription.trim() || "Registrado desde AgentLab Web Console",
      });
      const createdId = productId.trim();
      setSelectedProductId(createdId);
      setProductId("");
      setDisplayName("");
      setProductDescription("");
      setMessage(`Producto '${createdId}' creado y preseleccionado para enlazar su repositorio Git.`);
      await refresh();
    } catch (err) {
      setMessage(err instanceof ApiError ? err.message : "Error creando producto");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateRepo(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    setConflictAlert(null);

    const errors: Record<string, string> = {};
    if (!selectedProductId) errors.selectedProductId = "Primero registra y selecciona un Producto para enlazar este repositorio.";
    const ridErr = validateRepoId(repoId);
    if (ridErr) errors.repoId = ridErr;
    const urlErr = validateHttpsGitUrl(repoUrl);
    if (urlErr) errors.repoUrl = urlErr;
    const secErr = validateSecretRef(vaultRef);
    if (secErr) errors.vaultRef = secErr;
    if (!allowedPaths.split(",").map((s) => s.trim()).filter(Boolean).length) {
      errors.allowedPaths = "Indica al menos una carpeta permitida (ej. src/**).";
    }
    const devErr = validateOptionalHttpsUrl(devUrl);
    if (devErr) errors.devUrl = devErr;
    setRepoErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSubmitting(true);
    try {
      await api.createRepository({
        tenant_id: defaultTenant,
        product_id: selectedProductId,
        repo_id: repoId.trim(),
        repo_url: repoUrl.trim(),
        production_branch: productionBranch.trim() || "master",
        testing_branch: testingBranch.trim() || "testing",
        allowed_paths: allowedPaths.split(",").map((s) => s.trim()).filter(Boolean),
        forbidden_paths: forbiddenPaths.split(",").map((s) => s.trim()).filter(Boolean),
        vault_token_ref: vaultRef.trim(),
        languages: languages.split(",").map((s) => s.trim()).filter(Boolean),
        verification_profile: verificationProfile,
        dev_server_base_url: devUrl.trim() || null,
        dev_git_pull_mode: devMode,
        review_routes: reviewRoutes.split(",").map((s) => s.trim()).filter(Boolean),
      });
      setMessage(`Repositorio '${repoId.trim()}' enlazado al producto '${selectedProductId}' con protección ${productionBranch}/${testingBranch}.`);
      setRepoId("");
      setRepoUrl("");
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setConflictAlert("Conflicto de concurrencia (409): recarga antes de sobrescribir.");
      } else {
        setMessage(err instanceof ApiError ? err.message : "Error registrando repositorio");
      }
    } finally {
      setSubmitting(false);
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
    setSubmitting(true);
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
    } finally {
      setSubmitting(false);
    }
  }

  async function handleScan(repo: RepositoryRecord) {
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await api.scanRepository(repo.repo_id, repo.tenant_id, repo.product_id);
      setMessage(
        res.ok
          ? `Escaneo AST completado: commit ${res.base_commit_sha?.slice(0, 12)} · ${res.scanned_file_count ?? 0} archivos escaneados.`
          : res.detail ?? "Escaneo fallido",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Productos & Repositorios Git</h1>
        <p className="text-xs text-slate-400 mt-1">
          Paso 1: registra tu Producto (ej. <code className="font-mono text-cyan-300">masclientadmin</code>). Paso 2: enlázalo a su Repositorio Git seleccionando el Producto y una credencial activa de Vault.
        </p>
      </div>

      {!writable && (
        <div role="note" className="rounded-lg bg-amber-950/60 border border-amber-700/60 p-3 text-xs text-amber-200">
          Modo solo lectura: tu rol ({session.roles.join(", ")}) puede consultar productos y repositorios, pero no crearlos ni editarlos.
        </div>
      )}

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
        <div role="status" className="rounded-lg bg-slate-900 border border-cyan-700/50 p-3 text-xs text-cyan-200">
          {message}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {writable && (
          <form onSubmit={handleCreateProduct} noValidate className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-white">1. Registrar Producto</h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Un producto agrupa repositorios, manuales, servidores MCP y cambios del tenant <span className="font-mono text-slate-300">{defaultTenant}</span>.
              </p>
            </div>

            <FormField
              id="prod-id"
              label="Identificador del Producto (product_id)"
              required
              helper="Clave única en minúsculas sin espacios; enlaza repos, manuales y chat."
              example="masclientadmin"
              error={productErrors.productId}
            >
              <input
                id="prod-id"
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
                placeholder="masclientadmin"
                className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-2 text-xs font-mono"
              />
            </FormField>

            <FormField
              id="prod-name"
              label="Nombre visible"
              required
              helper="Nombre amigable mostrado en toda la consola."
              example="MAS Client Admin (Moodle 5)"
              error={productErrors.displayName}
            >
              <input
                id="prod-name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="MAS Client Admin"
                className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-2 text-xs"
              />
            </FormField>

            <FormField
              id="prod-desc"
              label="Descripción breve"
              helper="Contexto funcional opcional del producto."
              example="Panel corporativo de seguimiento y matrículas"
            >
              <input
                id="prod-desc"
                value={productDescription}
                onChange={(e) => setProductDescription(e.target.value)}
                placeholder="Descripción opcional..."
                className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-2 text-xs"
              />
            </FormField>

            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-medium text-white"
            >
              {submitting ? "Guardando..." : "Guardar Producto"}
            </button>

            <div className="pt-3 border-t border-slate-800 space-y-1.5 text-xs">
              <div className="font-medium text-slate-300">Productos registrados ({products.length})</div>
              {products.length === 0 ? (
                <p className="text-[11px] text-slate-500">Todavía no hay productos creados.</p>
              ) : (
                products.map((p) => (
                  <div key={`${p.tenant_id}:${p.product_id}`} className="flex justify-between items-center rounded bg-slate-950 px-2.5 py-1.5 border border-slate-800/80">
                    <span>
                      <span className="text-slate-100 font-medium">{p.display_name}</span>{" "}
                      <span className="font-mono text-cyan-300">({p.product_id})</span>
                    </span>
                    <span className="text-emerald-400 text-[11px]">{p.status}</span>
                  </div>
                ))
              )}
            </div>
          </form>
        )}

        {writable && (
          <form onSubmit={handleCreateRepo} noValidate className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-white">2. Registrar y Enlazar Repositorio Git</h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                AgentLab siempre trabaja en ramas feature aisladas y nunca hace push directo a las ramas protegidas.
              </p>
            </div>

            {products.length === 0 && (
              <div role="note" className="rounded bg-amber-950/50 border border-amber-700/60 p-2.5 text-[11px] text-amber-200">
                Prerrequisito: crea primero al menos un Producto en el panel izquierdo para poder enlazar este repositorio.
              </div>
            )}

            {activeSecrets.length === 0 && (
              <div role="note" className="rounded bg-amber-950/50 border border-amber-700/60 p-2.5 text-[11px] text-amber-200 flex items-center justify-between gap-2">
                <span>Prerrequisito: no hay credenciales activas en Vault para autenticar con GitHub.</span>
                {onSelectTab && (
                  <button
                    type="button"
                    onClick={() => onSelectTab("vault")}
                    className="px-2 py-1 rounded bg-amber-700 text-white shrink-0"
                  >
                    Ir a Vault
                  </button>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField
                id="repo-product-select"
                label="Producto al que se enlaza"
                required
                helper="Todo cambio del chat o bandeja para este producto usará este repo."
                error={repoErrors.selectedProductId}
              >
                <select
                  id="repo-product-select"
                  value={selectedProductId}
                  onChange={(e) => setSelectedProductId(e.target.value)}
                  className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-2 text-xs"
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
                id="repo-id"
                label="ID del Repositorio (repo_id)"
                required
                helper="Nombre interno único sin espacios."
                example="repo_masclientadmin"
                error={repoErrors.repoId}
              >
                <input
                  id="repo-id"
                  value={repoId}
                  onChange={(e) => setRepoId(e.target.value)}
                  placeholder="repo_masclientadmin"
                  className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-2 text-xs font-mono"
                />
              </FormField>
            </div>

            <FormField
              id="repo-url"
              label="URL HTTPS del Repositorio Git"
              required
              helper="URL HTTPS usada para clonar en workspace efímero y abrir PRs."
              example="https://github.com/MAS-Consultores/masclientadmin.git"
              error={repoErrors.repoUrl}
            >
              <input
                id="repo-url"
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
                placeholder="https://github.com/MAS-Consultores/masclientadmin.git"
                className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-2 text-xs font-mono"
              />
            </FormField>

            <FormField
              id="repo-vault-ref"
              label="Credencial GitHub en Vault (vault_token_ref)"
              required
              helper="Solo se muestran secretos activos (nunca pegues el token en claro aquí)."
              error={repoErrors.vaultRef}
            >
              {activeSecrets.length > 0 ? (
                <select
                  id="repo-vault-ref"
                  value={vaultRef}
                  onChange={(e) => setVaultRef(e.target.value)}
                  className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-2 text-xs font-mono"
                >
                  <option value="">-- Selecciona un secreto activo de Vault --</option>
                  {activeSecrets.map((s) => (
                    <option key={s.secret_ref} value={s.secret_ref}>
                      {s.secret_ref} ({s.provider} · v{s.version})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="repo-vault-ref"
                  value={vaultRef}
                  onChange={(e) => setVaultRef(e.target.value)}
                  placeholder={`secret://${defaultTenant}/github_token`}
                  className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-2 text-xs font-mono"
                />
              )}
              {revokedSecrets.length > 0 && (
                <p className="text-[10px] text-amber-300 mt-1">
                  Se ocultaron {revokedSecrets.length} secreto(s) revocado(s) para evitar enlaces rotos.
                </p>
              )}
            </FormField>

            <div className="grid grid-cols-2 gap-3">
              <FormField
                id="repo-prod-branch"
                label="Rama de producción protegida"
                required
                helper="Solo recibe merges tras aprobación 4-eyes."
                example="master"
              >
                <input
                  id="repo-prod-branch"
                  value={productionBranch}
                  onChange={(e) => setProductionBranch(e.target.value)}
                  className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs font-mono"
                />
              </FormField>

              <FormField
                id="repo-test-branch"
                label="Rama de integración protegida"
                required
                helper="Rama destino de los PRs desde feature."
                example="testing"
              >
                <input
                  id="repo-test-branch"
                  value={testingBranch}
                  onChange={(e) => setTestingBranch(e.target.value)}
                  className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs font-mono"
                />
              </FormField>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField
                id="repo-allowed-paths"
                label="Rutas permitidas (allowed_paths)"
                required
                helper="Carpetas/globs separadas por coma que el agente sí puede modificar."
                example="classes/**,templates/**,src/**"
                error={repoErrors.allowedPaths}
              >
                <input
                  id="repo-allowed-paths"
                  value={allowedPaths}
                  onChange={(e) => setAllowedPaths(e.target.value)}
                  className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs font-mono"
                />
              </FormField>

              <FormField
                id="repo-forbidden-paths"
                label="Rutas prohibidas (forbidden_paths)"
                helper="Archivos sensibles siempre bloqueados por DiffScopeGuard."
                example=".env*,config.php,secrets/**"
              >
                <input
                  id="repo-forbidden-paths"
                  value={forbiddenPaths}
                  onChange={(e) => setForbiddenPaths(e.target.value)}
                  className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs font-mono"
                />
              </FormField>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField
                id="repo-languages"
                label="Lenguajes del repositorio"
                required
                helper="Separados por coma para el mapeador AST."
                example="php,javascript,typescript"
              >
                <input
                  id="repo-languages"
                  value={languages}
                  onChange={(e) => setLanguages(e.target.value)}
                  className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs"
                />
              </FormField>

              <FormField
                id="repo-profile"
                label="Perfil de verificación Nivel 1"
                required
                helper="Conjunto rápido de linters/tests antes de subir a desarrollo."
              >
                <select
                  id="repo-profile"
                  value={verificationProfile}
                  onChange={(e) => setVerificationProfile(e.target.value)}
                  className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs"
                >
                  <option value="php_moodle">php_moodle (PHP / Moodle)</option>
                  <option value="python_pytest">python_pytest (Python / Pytest)</option>
                  <option value="node_vitest">node_vitest (React / TypeScript)</option>
                </select>
              </FormField>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField
                id="repo-dev-url"
                label="URL Servidor de Desarrollo"
                helper="Entorno donde se despliega la rama antes de abrir PR a testing."
                example="https://demo.masclientadmin.grupomasconsultores.cl"
                error={repoErrors.devUrl}
              >
                <input
                  id="repo-dev-url"
                  value={devUrl}
                  onChange={(e) => setDevUrl(e.target.value)}
                  placeholder="https://demo.masclientadmin.grupomasconsultores.cl"
                  className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs"
                />
              </FormField>

              <FormField
                id="repo-dev-mode"
                label="Modo de despliegue /gitPull"
                helper="manual_assisted te deja elegir la rama manualmente en /gitPull; auto_http lo ejecuta automático."
              >
                <select
                  id="repo-dev-mode"
                  value={devMode}
                  onChange={(e) => setDevMode(e.target.value as "auto_http" | "manual_assisted")}
                  className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs"
                >
                  <option value="manual_assisted">Asistido manual (manual_assisted)</option>
                  <option value="auto_http">Automático HTTP (auto_http)</option>
                </select>
              </FormField>
            </div>

            <FormField
              id="repo-front-routes"
              label="Rutas visuales para FrontReviewer"
              helper="Rutas relativas (coma) donde FrontReviewer tomará capturas y revisará errores JS/HTTP cuando cambie la UI."
              example="/local/masclientadmin/index.php,/dashboard"
            >
              <input
                id="repo-front-routes"
                value={reviewRoutes}
                onChange={(e) => setReviewRoutes(e.target.value)}
                className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs font-mono"
              />
            </FormField>

            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-medium text-white"
            >
              {submitting ? "Registrando repositorio..." : "Registrar Repositorio"}
            </button>
          </form>
        )}
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
        <h2 className="text-sm font-semibold text-white">Repositorios Configurados ({repos.length})</h2>
        {repos.length === 0 ? (
          <EmptyState
            title="Aún no hay repositorios Git enlazados"
            description="Crea un producto y enlaza tu repositorio de GitHub para habilitar el escaneo AST, parches gobernados y revisión visual FrontReviewer."
          />
        ) : (
          repos.map((r) => (
            <div key={r.repo_id} className="rounded-lg border border-slate-800 bg-slate-950 p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-4 flex-wrap">
                <div className="space-y-0.5">
                  <div className="font-semibold text-cyan-300">
                    {r.repo_id} · Producto: <span className="font-mono text-white">{r.product_id}</span>
                  </div>
                  <div className="text-slate-400">
                    {r.repo_url} · Protegidas: {r.production_branch}/{r.testing_branch} · Vault: {r.vault_token_ref}
                  </div>
                  <div className="text-slate-500">
                    allowed_paths: {r.allowed_paths.join(", ")} · Dev: {r.dev_server_base_url ?? "Sin servidor dev"} ({r.dev_git_pull_mode})
                  </div>
                </div>
                {writable && (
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
                      disabled={submitting}
                      onClick={() => void handleScan(r)}
                      className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200"
                    >
                      Probar Escaneo AST
                    </button>
                  </div>
                )}
              </div>
              {editingRepoId === r.repo_id && (
                <div className="pt-2 border-t border-slate-800 flex flex-wrap gap-2 items-center">
                  <input
                    aria-label="Editar allowed_paths"
                    value={editAllowedPaths}
                    onChange={(e) => setEditAllowedPaths(e.target.value)}
                    className="flex-1 rounded bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs font-mono"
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
                    disabled={submitting}
                    onClick={() => void handleSaveEdit(r)}
                    className="px-3 py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white"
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
          ))
        )}
      </div>
    </div>
  );
}
