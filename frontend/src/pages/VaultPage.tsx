import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../api/client";
import { EmptyState } from "../components/EmptyState";
import { FormField } from "../components/FormField";
import type { NavTab } from "../components/Layout";
import type { ProductRecord, VaultSecretMetadata, WebSessionContext } from "../types/api";
import { canWriteConfig, suggestSecretRef, validateSecretRef } from "../utils/validation";

interface VaultPageProps {
  session: WebSessionContext;
  onSelectTab?: (tab: NavTab) => void;
  initialProducts?: ProductRecord[];
}

/**
 * Strict Write-Only Vault Secret Manager (FR-003 / SC-002).
 * Clears raw secret input immediately on submit and NEVER persists secrets in browser storage.
 */
export function VaultPage({ session, onSelectTab, initialProducts }: VaultPageProps) {
  const defaultTenant = session.tenant_ids.find((t) => t !== "*") ?? "enaex_brasil";
  const writable = canWriteConfig(session);
  const [products, setProducts] = useState<ProductRecord[]>(initialProducts ?? []);
  const [secretsList, setSecretsList] = useState<VaultSecretMetadata[]>([]);
  const [productId, setProductId] = useState("*");
  const [provider, setProvider] = useState<VaultSecretMetadata["provider"]>("github");
  const [secretRef, setSecretRef] = useState(`secret://${defaultTenant}/github_token`);
  const [refEditedManually, setRefEditedManually] = useState(false);
  const [secretValue, setSecretValue] = useState("");
  const [rotatingRef, setRotatingRef] = useState<string | null>(null);
  const [rotateValue, setRotateValue] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  async function refresh() {
    const [secRes, prodRes] = await Promise.allSettled([
      api.listVaultSecrets(),
      initialProducts ? Promise.resolve({ items: initialProducts }) : api.listProducts(),
    ]);
    if (secRes.status === "fulfilled") setSecretsList(secRes.value.items);
    if (prodRes.status === "fulfilled") setProducts(prodRes.value.items);
  }

  useEffect(() => {
    void refresh().catch(() => {});
  }, []);

  function handleProviderOrProductChange(
    nextProvider: VaultSecretMetadata["provider"],
    nextProduct: string,
  ) {
    setProvider(nextProvider);
    setProductId(nextProduct);
    if (!refEditedManually) {
      setSecretRef(suggestSecretRef(defaultTenant, nextProvider, nextProduct));
    }
  }

  async function handleSaveSecret(e: FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    const errors: Record<string, string> = {};
    const refErr = validateSecretRef(secretRef);
    if (refErr) errors.secretRef = refErr;
    if (!secretValue.trim()) errors.secretValue = "Ingresa el valor del secreto para cifrarlo.";
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    const valueToSubmit = secretValue;
    setSecretValue("");
    setSubmitting(true);
    try {
      await api.writeVaultSecret({
        tenant_id: defaultTenant,
        product_id: productId || "*",
        secret_ref: secretRef.trim(),
        provider,
        secret_value: valueToSubmit,
      });
      setStatusMsg(
        `Secreto '${secretRef.trim()}' cifrado y guardado en Vault. Ahora puedes seleccionarlo al enlazar un Repositorio Git.`,
      );
      await refresh();
    } catch (err) {
      setStatusMsg(err instanceof ApiError ? err.message : "Error guardando secreto");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRotate(item: VaultSecretMetadata) {
    setStatusMsg(null);
    const nextVal = rotateValue;
    setRotateValue("");
    setRotatingRef(null);
    setSubmitting(true);
    try {
      await api.rotateVaultSecret({
        tenant_id: item.tenant_id,
        product_id: item.product_id,
        secret_ref: item.secret_ref,
        provider: item.provider,
        secret_value: nextVal,
      });
      setStatusMsg(`Secreto '${item.secret_ref}' rotado correctamente.`);
      await refresh();
    } catch (err) {
      setStatusMsg(err instanceof ApiError ? err.message : "Error rotando secreto");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRevoke(item: VaultSecretMetadata) {
    setStatusMsg(null);
    setSubmitting(true);
    try {
      await api.revokeVaultSecret(item.tenant_id, item.secret_ref);
      setStatusMsg(`Secreto '${item.secret_ref}' revocado. Ya no podrá usarse en nuevos repositorios.`);
      await refresh();
    } catch (err) {
      setStatusMsg(err instanceof ApiError ? err.message : "Error revocando secreto");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTestConnection(item: VaultSecretMetadata) {
    setStatusMsg(null);
    setSubmitting(true);
    try {
      const res = await api.testVaultConnection(item.tenant_id, item.secret_ref);
      setStatusMsg(`Test Connection (${item.secret_ref}): ${res.health.ok ? "OK" : "ERROR"} — ${res.health.detail}`);
      await refresh();
    } catch (err) {
      setStatusMsg(err instanceof ApiError ? err.message : "Error probando conexión");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Gestor de Secretos en Vault (Solo Escritura)</h1>
        <p className="text-xs text-slate-400 mt-1">
          Guarda aquí tus API keys y tokens (GitHub PAT, LiteLLM, Moodle wstoken, Dev `/gitPull`). Los valores en claro nunca se devuelven en GET, nunca vuelven a mostrarse tras guardar y nunca se almacenan en el navegador.
        </p>
      </div>

      {!writable && (
        <div role="note" className="rounded-lg bg-amber-950/60 border border-amber-700/60 p-3 text-xs text-amber-200">
          Modo solo lectura: tu rol actual ({session.roles.join(", ")}) no tiene permisos para crear o rotar secretos en Vault.
        </div>
      )}

      {statusMsg && (
        <div role="status" className="rounded-lg bg-slate-900 border border-cyan-700/50 p-3 text-xs text-cyan-200">
          {statusMsg}
        </div>
      )}

      {writable && (
        <form onSubmit={handleSaveSecret} noValidate className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-white">Guardar Credencial Cifrada</h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Para activar el modo Live, guarda tu token de GitHub (<code className="font-mono text-cyan-300">secret://{defaultTenant}/github_token</code>) y tu clave de LiteLLM (<code className="font-mono text-cyan-300">secret://{defaultTenant}/litellm_api_key</code>).
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <FormField
              id="vault-provider"
              label="Proveedor de la credencial"
              required
              helper="Define qué servicio usará este token y sugiere un nombre estándar."
            >
              <select
                id="vault-provider"
                value={provider}
                onChange={(e) =>
                  handleProviderOrProductChange(
                    e.target.value as VaultSecretMetadata["provider"],
                    productId,
                  )
                }
                className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-2 text-xs"
              >
                <option value="github">GitHub PAT / App Token</option>
                <option value="litellm">LiteLLM API Key</option>
                <option value="moodle">Moodle wstoken / Widget Proxy</option>
                <option value="dev_server">Dev Server /gitPull Token</option>
                <option value="slack">Slack Signing Secret</option>
                <option value="siem">SIEM Webhook Token</option>
                <option value="generic">Genérico</option>
              </select>
            </FormField>

            <FormField
              id="vault-product"
              label="Alcance de Producto"
              required
              helper="Elige un producto específico o '*' para compartir en todo el tenant."
            >
              <select
                id="vault-product"
                value={productId}
                onChange={(e) => handleProviderOrProductChange(provider, e.target.value)}
                className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-2 text-xs"
              >
                <option value="*">* (Todos los productos del tenant)</option>
                {products.map((p) => (
                  <option key={p.product_id} value={p.product_id}>
                    {p.display_name} ({p.product_id})
                  </option>
                ))}
              </select>
            </FormField>

            <FormField
              id="vault-secret-ref"
              label="Referencia Vault (secret_ref)"
              required
              helper="Dirección simbólica que luego elegirás en Repositorios Git (nunca pongas el secreto aquí)."
              example={`secret://${defaultTenant}/github_token`}
              error={fieldErrors.secretRef}
            >
              <input
                id="vault-secret-ref"
                value={secretRef}
                onChange={(e) => {
                  setRefEditedManually(true);
                  setSecretRef(e.target.value);
                }}
                placeholder={`secret://${defaultTenant}/github_token`}
                className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-2 text-xs font-mono"
              />
            </FormField>
          </div>

          <FormField
            id="vault-secret-value"
            label="Valor del secreto"
            required
            helper="Se cifra en el servidor y se limpia inmediatamente de este campo tras guardar."
            error={fieldErrors.secretValue}
          >
            <input
              id="vault-secret-value"
              type="password"
              autoComplete="new-password"
              value={secretValue}
              onChange={(e) => setSecretValue(e.target.value)}
              placeholder="Pega aquí tu API Key o token (ej. ghp_... o sk-...)"
              className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-2 text-xs"
            />
          </FormField>

          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-medium text-white"
          >
            {submitting ? "Cifrando y guardando..." : "Guardar en Vault (Cifrado)"}
          </button>
        </form>
      )}

      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Metadatos Configurados ({secretsList.length})</h2>
          {onSelectTab && secretsList.some((s) => s.configured) && (
            <button
              type="button"
              onClick={() => onSelectTab("repos")}
              className="text-xs text-cyan-400 underline"
            >
              Siguiente paso: Enlazar en Productos & Repos →
            </button>
          )}
        </div>

        {secretsList.length === 0 ? (
          <EmptyState
            title="Aún no hay secretos configurados en Vault"
            description="Guarda primero tu token de GitHub o clave de LiteLLM en el formulario superior para conectar repositorios y agentes sin archivos .env."
          />
        ) : (
          secretsList.map((s) => (
            <div key={s.secret_ref} className="rounded-lg border border-slate-800 bg-slate-950 p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-4 flex-wrap">
                <div className="space-y-0.5">
                  <div className="font-mono text-cyan-300 flex items-center gap-2">
                    <span>{s.secret_ref}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-sans ${
                        s.configured
                          ? "bg-emerald-950 text-emerald-300 border border-emerald-800/60"
                          : "bg-rose-950 text-rose-300 border border-rose-800/60"
                      }`}
                    >
                      {s.configured ? "activo" : s.status}
                    </span>
                  </div>
                  <div className="text-slate-400">
                    Proveedor: {s.provider} · Producto: {s.product_id} · Versión: v{s.version} · Rotado: {s.last_rotated_at}
                  </div>
                  {s.last_health_check && (
                    <div className={s.last_health_check.ok ? "text-emerald-400" : "text-rose-400"}>
                      Test Connection: {s.last_health_check.detail}
                    </div>
                  )}
                </div>
                {writable && (
                  <div className="flex gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleTestConnection(s)}
                      className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200"
                    >
                      Test Connection
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => {
                        setRotatingRef(s.secret_ref);
                        setRotateValue("");
                      }}
                      className="px-2.5 py-1.5 rounded bg-cyan-800 hover:bg-cyan-700 disabled:opacity-50 text-white"
                    >
                      Rotar
                    </button>
                    {s.configured && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleRevoke(s)}
                        className="px-2.5 py-1.5 rounded bg-rose-800 hover:bg-rose-700 disabled:opacity-50 text-white"
                      >
                        Revocar
                      </button>
                    )}
                  </div>
                )}
              </div>
              {rotatingRef === s.secret_ref && (
                <div className="pt-2 border-t border-slate-800 flex gap-2">
                  <input
                    aria-label="Nuevo valor de rotación"
                    type="password"
                    autoComplete="new-password"
                    value={rotateValue}
                    onChange={(e) => setRotateValue(e.target.value)}
                    placeholder="Nuevo valor secreto (solo escritura)"
                    className="flex-1 rounded bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    disabled={!rotateValue || submitting}
                    onClick={() => void handleRotate(s)}
                    className="px-3 py-1.5 rounded bg-cyan-600 text-white disabled:opacity-40"
                  >
                    Confirmar Rotación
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
