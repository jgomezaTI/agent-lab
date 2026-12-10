import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../api/client";
import type { VaultSecretMetadata, WebSessionContext } from "../types/api";

interface VaultPageProps {
  session: WebSessionContext;
}

/**
 * Strict Write-Only Vault Secret Manager (FR-003 / SC-002).
 * Clears raw secret input immediately on submit and NEVER persists secrets in browser storage.
 */
export function VaultPage({ session }: VaultPageProps) {
  const defaultTenant = session.tenant_ids.find((t) => t !== "*") ?? "enaex_brasil";
  const [secretsList, setSecretsList] = useState<VaultSecretMetadata[]>([]);
  const [productId, setProductId] = useState("masclientadmin");
  const [secretRef, setSecretRef] = useState(`secret://${defaultTenant}/github_token`);
  const [provider, setProvider] = useState<VaultSecretMetadata["provider"]>("github");
  const [secretValue, setSecretValue] = useState("");
  const [rotatingRef, setRotatingRef] = useState<string | null>(null);
  const [rotateValue, setRotateValue] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  async function refresh() {
    const res = await api.listVaultSecrets();
    setSecretsList(res.items);
  }

  useEffect(() => {
    void refresh().catch(() => {});
  }, []);

  async function handleSaveSecret(e: FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    const valueToSubmit = secretValue;
    setSecretValue("");
    try {
      await api.writeVaultSecret({
        tenant_id: defaultTenant,
        product_id: productId,
        secret_ref: secretRef,
        provider,
        secret_value: valueToSubmit,
      });
      setStatusMsg(`Secreto '${secretRef}' cifrado y almacenado en Vault (solo escritura).`);
      await refresh();
    } catch (err) {
      setStatusMsg(err instanceof ApiError ? err.message : "Error guardando secreto");
    }
  }

  async function handleRotate(item: VaultSecretMetadata) {
    setStatusMsg(null);
    const nextVal = rotateValue;
    setRotateValue("");
    setRotatingRef(null);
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
    }
  }

  async function handleRevoke(item: VaultSecretMetadata) {
    setStatusMsg(null);
    try {
      await api.revokeVaultSecret(item.tenant_id, item.secret_ref);
      setStatusMsg(`Secreto '${item.secret_ref}' revocado.`);
      await refresh();
    } catch (err) {
      setStatusMsg(err instanceof ApiError ? err.message : "Error revocando secreto");
    }
  }

  async function handleTestConnection(item: VaultSecretMetadata) {
    setStatusMsg(null);
    try {
      const res = await api.testVaultConnection(item.tenant_id, item.secret_ref);
      setStatusMsg(`Test Connection (${item.secret_ref}): ${res.health.ok ? "OK" : "ERROR"} — ${res.health.detail}`);
      await refresh();
    } catch (err) {
      setStatusMsg(err instanceof ApiError ? err.message : "Error probando conexión");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Gestor de Secretos en Vault (Solo Escritura)</h1>
        <p className="text-xs text-slate-400 mt-1">
          Los valores en claro nunca se devuelven en GET, nunca se muestran tras guardar y nunca se almacenan en el navegador.
        </p>
      </div>

      {statusMsg && (
        <div className="rounded-lg bg-slate-900 border border-cyan-700/50 p-3 text-xs text-cyan-200">
          {statusMsg}
        </div>
      )}

      <form onSubmit={handleSaveSecret} className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
        <h2 className="text-sm font-semibold text-white">Guardar Secreto</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <input
            aria-label="Producto"
            value={productId}
            onChange={(e) => setProductId(e.target.value)}
            placeholder="product_id"
            className="rounded bg-slate-950 border border-slate-700 px-3 py-2 text-xs"
          />
          <input
            aria-label="Referencia Vault"
            value={secretRef}
            onChange={(e) => setSecretRef(e.target.value)}
            placeholder="secret://tenant/key"
            className="rounded bg-slate-950 border border-slate-700 px-3 py-2 text-xs"
          />
          <select
            aria-label="Proveedor"
            value={provider}
            onChange={(e) => setProvider(e.target.value as VaultSecretMetadata["provider"])}
            className="rounded bg-slate-950 border border-slate-700 px-3 py-2 text-xs"
          >
            <option value="github">GitHub PAT / App</option>
            <option value="moodle">Moodle wstoken / Widget</option>
            <option value="litellm">LiteLLM API Key</option>
            <option value="dev_server">Dev Server /gitPull</option>
            <option value="slack">Slack Signing Secret</option>
            <option value="siem">SIEM Webhook</option>
            <option value="generic">Genérico</option>
          </select>
        </div>
        <input
          aria-label="Valor del secreto"
          type="password"
          autoComplete="new-password"
          value={secretValue}
          onChange={(e) => setSecretValue(e.target.value)}
          placeholder="Ingresa API Key / Token (se cifrará y borrará del formulario)"
          required
          className="w-full rounded bg-slate-950 border border-slate-700 px-3 py-2 text-xs"
        />
        <button type="submit" className="px-4 py-2 rounded bg-cyan-600 hover:bg-cyan-500 text-xs font-medium text-white">
          Guardar en Vault (Cifrado)
        </button>
      </form>

      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
        <h2 className="text-sm font-semibold text-white">Metadatos Configurados ({secretsList.length})</h2>
        {secretsList.map((s) => (
          <div key={s.secret_ref} className="rounded-lg border border-slate-800 bg-slate-950 p-3 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <div className="font-mono text-cyan-300">{s.secret_ref}</div>
                <div className="text-slate-400">
                  Proveedor: {s.provider} · Versión: v{s.version} · Estado: {s.configured ? "configured" : s.status} · Rotado: {s.last_rotated_at}
                </div>
                {s.last_health_check && (
                  <div className={s.last_health_check.ok ? "text-emerald-400" : "text-rose-400"}>
                    Test Connection: {s.last_health_check.detail}
                  </div>
                )}
              </div>
              <div className="flex gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleTestConnection(s)}
                  className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                >
                  Test Connection
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRotatingRef(s.secret_ref);
                    setRotateValue("");
                  }}
                  className="px-2.5 py-1.5 rounded bg-cyan-800 hover:bg-cyan-700 text-white"
                >
                  Rotar
                </button>
                {s.configured && (
                  <button
                    type="button"
                    onClick={() => void handleRevoke(s)}
                    className="px-2.5 py-1.5 rounded bg-rose-800 hover:bg-rose-700 text-white"
                  >
                    Revocar
                  </button>
                )}
              </div>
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
                  disabled={!rotateValue}
                  onClick={() => void handleRotate(s)}
                  className="px-3 py-1.5 rounded bg-cyan-600 text-white disabled:opacity-40"
                >
                  Confirmar Rotación
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
