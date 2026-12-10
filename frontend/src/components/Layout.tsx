import type { ReactNode } from "react";
import {
  Activity,
  AlertTriangle,
  BookOpen,
  GitBranch,
  KeyRound,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  ShieldCheck,
} from "lucide-react";
import type { ConnectorStatus, WebSessionContext } from "../types/api";

export type NavTab =
  | "overview"
  | "repos"
  | "vault"
  | "manuals_mcp"
  | "changes"
  | "audit"
  | "chat";

interface LayoutProps {
  session: WebSessionContext;
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onLogout: () => void;
  degradedConnectors: ConnectorStatus[];
  adapterMode?: "live" | "offline_deterministic";
  children: ReactNode;
}

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof LayoutDashboard }[] = [
  { id: "overview", label: "Resumen", icon: LayoutDashboard },
  { id: "repos", label: "Productos & Repos", icon: GitBranch },
  { id: "vault", label: "Vault Secretos", icon: KeyRound },
  { id: "manuals_mcp", label: "Manuales & MCP", icon: BookOpen },
  { id: "changes", label: "Cambios & PR 4-Eyes", icon: ShieldCheck },
  { id: "audit", label: "Auditoría v1.1.0", icon: Activity },
  { id: "chat", label: "Chat Playground", icon: MessageSquare },
];

export function Layout({
  session,
  activeTab,
  onSelectTab,
  onLogout,
  degradedConnectors,
  adapterMode = "offline_deterministic",
  children,
}: LayoutProps) {
  return (
    <div className="min-h-screen flex bg-slate-950 text-slate-100">
      <aside className="w-64 shrink-0 border-r border-slate-800 bg-slate-900/70 flex flex-col">
        <div className="p-5 border-b border-slate-800 space-y-2">
          <div>
            <div className="text-lg font-semibold tracking-tight text-cyan-400">AgentLab Console</div>
            <div className="text-xs text-slate-400 mt-0.5">Constitution v1.1.0 · Zero-CLI</div>
          </div>
          <span
            className={`inline-block px-2 py-0.5 rounded text-[10px] font-medium border ${
              adapterMode === "live"
                ? "bg-emerald-950/70 text-emerald-300 border-emerald-700/60"
                : "bg-slate-800 text-amber-300 border-amber-700/40"
            }`}
          >
            {adapterMode === "live" ? "Modo Live: GitHub + LiteLLM" : "Modo Sandbox Offline"}
          </span>
        </div>
        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  active
                    ? "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
                    : "text-slate-300 hover:bg-slate-800/80"
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
        <div className="p-4 border-t border-slate-800 space-y-2 text-xs">
          <div className="font-medium text-slate-200 truncate">{session.email}</div>
          <div className="flex flex-wrap gap-1">
            {session.roles.map((r) => (
              <span
                key={r}
                className="px-2 py-0.5 rounded bg-slate-800 text-cyan-300 border border-slate-700"
              >
                {r}
              </span>
            ))}
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="w-full mt-2 flex items-center justify-center gap-2 px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200"
          >
            <LogOut className="w-3.5 h-3.5" />
            Cerrar sesión
          </button>
        </div>
      </aside>

      <main className="flex-1 min-w-0 flex flex-col">
        {degradedConnectors.length > 0 && (
          <div
            role="alert"
            className="bg-amber-950/80 border-b border-amber-700/60 px-6 py-2.5 text-amber-200 text-sm flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
            <span>
              Conectores degradados:{" "}
              {degradedConnectors.map((c) => `${c.connector} (${c.detail})`).join(" · ")}
            </span>
          </div>
        )}
        <div className="flex-1 p-6 max-w-6xl w-full mx-auto">{children}</div>
      </main>
    </div>
  );
}
