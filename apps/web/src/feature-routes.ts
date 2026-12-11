/** Navigation entries. The pages themselves are file routes under src/routes (lazy-loaded). */
export const featureRoutes = [
  { to: "/", labelKey: "title" },
  { to: "/clients", labelKey: "nav.clientsRepos" },
  { to: "/mcp-tools", labelKey: "nav.mcpCatalog" },
  { to: "/vault", labelKey: "nav.vault" },
  { to: "/activity", labelKey: "nav.audit" },
] as const;
