export const knowledgeMcpPermissions = {
  category: "servidores_mcp",
  actions: [
    { code: "ver", description: "Ver los servidores MCP de Conocimiento, su cumplimiento del contrato MAS y el resumen del corpus." },
    { code: "registrar", description: "Registrar un servidor MCP de Conocimiento (se valida el contrato MAS antes de guardarlo)." },
    { code: "sincronizar", description: "Volver a validar un servidor MCP de Conocimiento y refrescar el resumen de su corpus." },
  ],
} as const;
