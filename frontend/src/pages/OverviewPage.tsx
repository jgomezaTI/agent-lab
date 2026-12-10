import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { NavTab } from "../components/Layout";
import { SetupChecklist, type OnboardingChecklistStep } from "../components/SetupChecklist";
import type { WebSessionContext } from "../types/api";

interface OverviewPageProps {
  session: WebSessionContext;
  onSelectTab?: (tab: NavTab) => void;
  adapterMode?: "live" | "offline_deterministic";
  initialCounts?: {
    activeSecrets: number;
    products: number;
    repos: number;
    manuals: number;
    changes: number;
  };
}

export function OverviewPage({
  session,
  onSelectTab,
  adapterMode = "offline_deterministic",
  initialCounts,
}: OverviewPageProps) {
  const [counts, setCounts] = useState(
    initialCounts ?? { activeSecrets: 0, products: 0, repos: 0, manuals: 0, changes: 0 },
  );

  useEffect(() => {
    if (initialCounts) return;
    void (async () => {
      try {
        const [v, p, r, c, m] = await Promise.allSettled([
          api.listVaultSecrets(),
          api.listProducts(),
          api.listRepositories(),
          api.listChanges(),
          api.listManuals(),
        ]);
        setCounts({
          activeSecrets:
            v.status === "fulfilled" ? v.value.items.filter((s) => s.configured).length : 0,
          products: p.status === "fulfilled" ? p.value.items.length : 0,
          repos: r.status === "fulfilled" ? r.value.items.length : 0,
          changes: c.status === "fulfilled" ? c.value.items.length : 0,
          manuals: m.status === "fulfilled" ? m.value.items.length : 0,
        });
      } catch {
        // non-fatal overview fetch
      }
    })();
  }, [initialCounts]);

  const checklistSteps: OnboardingChecklistStep[] = [
    {
      step_id: "vault",
      step_number: 1,
      title: "Guardar credenciales en Vault",
      description:
        "Almacena de forma cifrada (solo escritura) tu GitHub PAT y API Key de LiteLLM para que los repositorios y agentes los referencien con secret://...",
      completed: counts.activeSecrets > 0,
      target_tab: "vault",
      cta_label: "Ir a Vault",
    },
    {
      step_id: "product",
      step_number: 2,
      title: "Registrar un Producto",
      description:
        "Crea la ficha del producto (ej. masclientadmin) que agrupará sus repositorios Git, manuales, servidores MCP y solicitudes de cambio.",
      completed: counts.products > 0,
      target_tab: "repos",
      cta_label: "Crear Producto",
    },
    {
      step_id: "repo",
      step_number: 3,
      title: "Enlazar Repositorio Git y Servidor Dev",
      description:
        "Vincula el repositorio al producto, define carpetas permitidas (allowed_paths), protege master/testing y configura tu servidor demo/gitPull.",
      completed: counts.repos > 0,
      target_tab: "repos",
      cta_label: "Enlazar Repo",
    },
    {
      step_id: "manual",
      step_number: 4,
      title: "Cargar Manuales de Conocimiento",
      description:
        "Sube archivos .md, .txt o .tex para que el Chat Playground y el widget respondan con citas verificadas.",
      completed: counts.manuals > 0,
      target_tab: "manuals_mcp",
      cta_label: "Subir Manual",
    },
    {
      step_id: "workflow",
      step_number: 5,
      title: "Probar en Chat o Crear Cambio de Código",
      description:
        "Ejecuta consultas fundamentadas en Chat Playground o lanza un cambio gobernado con revisión visual FrontReviewer y aprobación 4-eyes.",
      completed: counts.changes > 0,
      target_tab: counts.repos > 0 ? "changes" : "chat",
      cta_label: counts.repos > 0 ? "Abrir Cambios" : "Abrir Chat",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">Panel General de AgentLab</h1>
          <p className="text-sm text-slate-400 mt-1">
            Tenants autorizados: {session.tenant_ids.join(", ")} · Método: {session.auth_method}
          </p>
        </div>
        <div
          className={`rounded-lg border px-3 py-2 text-xs ${
            adapterMode === "live"
              ? "border-emerald-700/60 bg-emerald-950/40 text-emerald-200"
              : "border-amber-700/50 bg-amber-950/30 text-amber-200"
          }`}
        >
          <div className="font-semibold">
            {adapterMode === "live" ? "Modo Live Activo (GitHub + LiteLLM)" : "Modo Sandbox Offline"}
          </div>
          <div className="text-[11px] opacity-85 mt-0.5">
            {adapterMode === "live"
              ? "Las acciones ejecutan integraciones reales usando credenciales del Vault."
              : "Pruebas locales deterministas sin consumir API keys externas."}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: "Secretos Activos", value: counts.activeSecrets },
          { label: "Productos", value: counts.products },
          { label: "Repositorios Git", value: counts.repos },
          { label: "Manuales", value: counts.manuals },
          { label: "Cambios Código", value: counts.changes },
        ].map((card) => (
          <div key={card.label} className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">{card.label}</div>
            <div className="text-2xl font-bold text-cyan-300 mt-1.5">{card.value}</div>
          </div>
        ))}
      </div>

      <SetupChecklist steps={checklistSteps} onNavigate={onSelectTab} />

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
