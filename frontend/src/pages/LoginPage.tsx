import { useState, type FormEvent } from "react";
import { Shield } from "lucide-react";
import { api, ApiError } from "../api/client";
import type { WebSessionContext } from "../types/api";

interface LoginPageProps {
  onAuthenticated: (session: WebSessionContext) => void;
  sessionExpiredBanner?: boolean;
}

export function LoginPage({ onAuthenticated, sessionExpiredBanner }: LoginPageProps) {
  const [email, setEmail] = useState("admin@agentlab.local");
  const [password, setPassword] = useState("admin1234");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const sess = await api.login(email, password);
      onAuthenticated(sess);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Error de autenticación");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 px-4">
      <div className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900/90 p-8 shadow-2xl space-y-6">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-lg bg-cyan-500/15 text-cyan-400">
            <Shield className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-white">AgentLab Web Console</h1>
            <p className="text-xs text-slate-400">OIDC / Cookie HttpOnly + CSRF · Constitution v1.1.0</p>
          </div>
        </div>

        {sessionExpiredBanner && (
          <div role="alert" className="rounded-lg bg-amber-950/60 border border-amber-700/60 p-3 text-xs text-amber-200">
            Tu sesión expiró. Vuelve a autenticarte para continuar sin perder contexto.
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-lg bg-rose-950/60 border border-rose-700/60 p-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-xs font-medium text-slate-300 mb-1">
              Correo corporativo
            </label>
            <input
              id="login-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-500"
            />
          </div>
          <div>
            <label htmlFor="login-password" className="block text-xs font-medium text-slate-300 mb-1">
              Contraseña
            </label>
            <input
              id="login-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-500"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 py-2.5 text-sm font-medium text-white transition-colors"
          >
            {loading ? "Validando sesión..." : "Iniciar sesión"}
          </button>
        </form>

        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-[11px] text-slate-400 space-y-1">
          <div className="font-medium text-slate-300">Roles disponibles en modo desarrollo local:</div>
          <div>• <span className="font-mono text-slate-200">admin@agentlab.local</span> (plataforma/aprobador)</div>
          <div>• <span className="font-mono text-slate-200">customer@enaex.local</span> (admin cliente / operador)</div>
          <div>• <span className="font-mono text-slate-200">approver@agentlab.local</span> (aprobador 4-eyes independiente)</div>
          <div>• <span className="font-mono text-slate-200">auditor@agentlab.local</span> (auditor solo lectura)</div>
        </div>
      </div>
    </div>
  );
}
