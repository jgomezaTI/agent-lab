export const featureRoutes = [
  {
    to: "/",
    labelKey: "title",
    load: () => import("./features/home/index"),
  },
  {
    to: "/clients",
    labelKey: "nav.clientsRepos",
    load: () => import("./features/clients/index"),
  },
  {
    to: "/mcp-tools",
    labelKey: "nav.mcpCatalog",
    load: () => import("./features/mcp-catalog/index"),
  },
  {
    to: "/vault",
    labelKey: "nav.vault",
    load: () => import("./features/vault/index"),
  },
  {
    to: "/activity",
    labelKey: "nav.audit",
    load: () => import("./features/audit/index"),
  },
] as const;
