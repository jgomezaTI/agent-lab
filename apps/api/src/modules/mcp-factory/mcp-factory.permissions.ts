export const mcpFactoryPermissions = {
  category: "mcp_factory",
  actions: [
    { code: "ver", description: "Ver propuestas de cambio y sus reportes de control." },
    { code: "crear", description: "Solicitar la generación de una herramienta MCP o un cambio de producto." },
    { code: "aprobar", description: "Aprobar o rechazar propuestas generadas (cuatro ojos)." },
    { code: "publicar", description: "Abrir el Pull Request hacia testing de una propuesta aprobada." },
  ],
} as const;
