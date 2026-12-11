export const auditLogPermissions = {
  category: "auditoria",
  actions: [
    { code: "ver", description: "Consultar la bitácora de auditoría del propio alcance." },
    { code: "exportar", description: "Exportar la bitácora en CSV o JSONL (máximo 10.000 filas)." },
  ],
} as const;
