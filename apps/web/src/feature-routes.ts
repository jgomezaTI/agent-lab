/** Navigation entries. The pages themselves are file routes under src/routes (lazy-loaded). Order and groups follow spec 018 FR-005. */
const ADMIN = { labelKey: "nav.groups.admin" } as const;
const AUTOMATION = { labelKey: "nav.groups.automation" } as const;
const AUDIT = { labelKey: "nav.groups.audit" } as const;

export const featureRoutes = [
  { to: "/", labelKey: "title", descriptionKey: "pages.home.description", group: null },
  { to: "/clients", labelKey: "nav.clientsRepos", descriptionKey: "pages.clients.description", group: ADMIN },
  { to: "/vault", labelKey: "nav.vault", descriptionKey: "pages.vault.description", group: ADMIN },
  { to: "/integrations", labelKey: "nav.integrations", descriptionKey: "pages.integrations.description", group: ADMIN },
  { to: "/mcp-tools", labelKey: "nav.mcpCatalog", descriptionKey: "pages.mcpTools.description", group: AUTOMATION },
  { to: "/mcp-factory", labelKey: "nav.mcpFactory", descriptionKey: "pages.mcpFactory.description", group: AUTOMATION },
  { to: "/approvals", labelKey: "nav.prGovernance", descriptionKey: "pages.approvals.description", group: AUTOMATION },
  { to: "/activity", labelKey: "nav.audit", descriptionKey: "pages.activity.description", group: AUDIT },
] as const;
