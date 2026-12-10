import { useEffect, useState } from "react";
import { api, setOnUnauthorized } from "./api/client";
import { Layout, type NavTab } from "./components/Layout";
import { AuditExplorerPage } from "./pages/AuditExplorerPage";
import { ChangesWorkspacePage } from "./pages/ChangesWorkspacePage";
import { ChatPlaygroundPage } from "./pages/ChatPlaygroundPage";
import { LoginPage } from "./pages/LoginPage";
import { ManualsAndMcpPage } from "./pages/ManualsAndMcpPage";
import { OverviewPage } from "./pages/OverviewPage";
import { ReposAndProductsPage } from "./pages/ReposAndProductsPage";
import { VaultPage } from "./pages/VaultPage";
import type { ConnectorStatus, WebSessionContext } from "./types/api";

export function App() {
  const [session, setSession] = useState<WebSessionContext | null>(null);
  const [checking, setChecking] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>("overview");
  const [auditTraceId, setAuditTraceId] = useState("");
  const [degradedConnectors, setDegradedConnectors] = useState<ConnectorStatus[]>([]);

  useEffect(() => {
    setOnUnauthorized(() => {
      setSession(null);
      setSessionExpired(true);
    });
    void api
      .me()
      .then((s) => {
        setSession(s);
        setSessionExpired(false);
      })
      .catch(() => {
        setSession(null);
      })
      .finally(() => setChecking(false));
    return () => setOnUnauthorized(null);
  }, []);

  useEffect(() => {
    if (!session) return;
    void api
      .connectorsHealth()
      .then((h) => {
        setDegradedConnectors(h.connectors.filter((c) => c.status !== "ok"));
      })
      .catch(() => {});
  }, [session]);

  async function handleLogout() {
    try {
      await api.logout();
    } finally {
      setSession(null);
      setSessionExpired(false);
    }
  }

  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-400 text-sm">
        Verificando sesión segura...
      </div>
    );
  }

  if (!session) {
    return (
      <LoginPage
        sessionExpiredBanner={sessionExpired}
        onAuthenticated={(s) => {
          setSession(s);
          setSessionExpired(false);
        }}
      />
    );
  }

  return (
    <Layout
      session={session}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      onLogout={() => void handleLogout()}
      degradedConnectors={degradedConnectors}
    >
      {activeTab === "overview" && <OverviewPage session={session} />}
      {activeTab === "repos" && <ReposAndProductsPage session={session} />}
      {activeTab === "vault" && <VaultPage session={session} />}
      {activeTab === "manuals_mcp" && <ManualsAndMcpPage session={session} />}
      {activeTab === "changes" && <ChangesWorkspacePage session={session} />}
      {activeTab === "audit" && <AuditExplorerPage initialTraceFilter={auditTraceId} />}
      {activeTab === "chat" && (
        <ChatPlaygroundPage
          session={session}
          onInspectTrace={(traceId) => {
            setAuditTraceId(traceId);
            setActiveTab("audit");
          }}
        />
      )}
    </Layout>
  );
}

export default App;
