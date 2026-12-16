import type { NavItem } from "./shell/types";
/** Navigation entries. The pages themselves are file routes under src/routes (lazy-loaded). Order and groups follow spec 018 FR-005; icons follow spec 021 FR-011. */
const ADMIN = { labelKey: "nav.groups.admin" } as const;
const AUTOMATION = { labelKey: "nav.groups.automation" } as const;
const AUDIT = { labelKey: "nav.groups.audit" } as const;

export const featureRoutes = [
  { to: "/", icon: "home", labelKey: "title", descriptionKey: "pages.home.description", group: null },
  { to: "/clients", icon: "folder", labelKey: "nav.clientsRepos", descriptionKey: "pages.clients.description", group: ADMIN },
  { to: "/vault", icon: "lock", labelKey: "nav.vault", descriptionKey: "pages.vault.description", group: ADMIN },
  { to: "/integrations", icon: "link", labelKey: "nav.integrations", descriptionKey: "pages.integrations.description", group: ADMIN },
  { to: "/mcp-tools", icon: "grid", labelKey: "nav.mcpCatalog", descriptionKey: "pages.mcpTools.description", group: AUTOMATION },
  { to: "/mcp-factory", icon: "box", labelKey: "nav.mcpFactory", descriptionKey: "pages.mcpFactory.description", group: AUTOMATION },
  { to: "/approvals", icon: "git-branch", labelKey: "nav.prGovernance", descriptionKey: "pages.approvals.description", group: AUTOMATION },
  { to: "/activity", icon: "pulse", labelKey: "nav.audit", descriptionKey: "pages.activity.description", group: AUDIT },
] as const satisfies readonly NavItem[];
