import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { WebSessionContext } from "../types/api";

interface OverviewPageProps {
  session: WebSessionContext;
}

export function OverviewPage({ session }: OverviewPageProps) {
  const [counts, setCounts] = useState({ products: 0, repos: 0, changes: 0, manuals: 0 });

  useEffect(() => {
    void (async () => {
      try {
        const [p, r, c, m] = await Promise.allSettled([
          api.listProducts(),
          api.listRepositories(),
          api.listChanges(),
          api.listManuals(),
        ]);
        setCounts({
          products: p.status === "fulfilled" ? p.value.items.length : 0,
          repos: r.status === "fulfilled" ? r.value.items.length : 0,
          changes: c.status === "fulfilled" ? c.value.items.length : 0,
          manuals: m.status === "fulfilled" ? m.value.items.length : 0,
        });
      } catch {
        // non-fatal overview fetch
      }
    })();
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Panel General de AgentLab</h1>
        <p className="text-sm text-slate-400 mt-1">
          Tenants autorizados: {session.tenant_ids.join(", ")} · Método: {session.auth_method}
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: "Productos", value: counts.products },
          { label: "Repositorios Git", value: counts.repos },
          { label: "Solicitudes de Cambio", value: counts.changes },
          { label: "Manuales Indexados", value: counts.manuals },
        ].map((card) => (
          <div
            key={card.label}
            className="rounded-xl border border-slate-800 bg-slate-900/70 p-5"
          >
            <div className="text-xs uppercase tracking-wider text-slate-400">{card.label}</div>
            <div className="text-3xl font-bold text-cyan-300 mt-2">{card.value}</div>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-2 text-sm text-slate-300">
        <h2 className="font-semibold text-white">Invariantes de Seguridad Activas (Constitution v1.1.0)</h2>
        <ul className="list-disc pl-5 space-y-1 text-xs text-slate-300">
          <li>Vault en modo solo escritura: ningún secreto en claro viaja en respuestas GET ni se guarda en el navegador.</li>
          <li>Promoción escalonada obligatoria: rama feature → demo.&lt;producto&gt;/gitPull + FrontReviewer → testing → aprobación 4-eyes → master.</li>
          <li>Auditoría JSON append-only inmutable en cada login, denegación RBAC, mutación de configuración, rotación de secretos, chat y PR.</li>
        </ul>
      </div>
    </div>
  );
}
