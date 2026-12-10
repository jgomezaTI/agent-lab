export const mcpCatalogPermissions = {
  category: "herramientas_mcp",
  actions: [
    { code: "ver", description: "Ver el catálogo de herramientas MCP del propio alcance." },
    { code: "crear", description: "Registrar manualmente una herramienta MCP en borrador." },
    { code: "cambiar_estado", description: "Cambiar el estado del ciclo de vida de una herramienta MCP." },
  ],
} as const;
