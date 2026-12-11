/** Navigation entries. The pages themselves are file routes under src/routes (lazy-loaded). */
export const featureRoutes = [
  { to: "/", labelKey: "title" },
  { to: "/clients", labelKey: "nav.clientsRepos" },
  { to: "/mcp-tools", labelKey: "nav.mcpCatalog" },
  { to: "/mcp-factory", labelKey: "nav.mcpFactory" },
  { to: "/approvals", labelKey: "nav.prGovernance" },
  { to: "/vault", labelKey: "nav.vault" },
  { to: "/integrations", labelKey: "nav.integrations" },
  { to: "/activity", labelKey: "nav.audit" },
] as const;
