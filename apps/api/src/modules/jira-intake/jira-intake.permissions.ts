export const jiraIntakePermissions = {
  category: "integraciones",
  actions: [
    { code: "ver", description: "Ver conexiones Jira, reglas de enrutamiento, historial de entregas y el almacén de secretos activo." },
    { code: "configurar", description: "Crear o eliminar conexiones Jira y reglas de enrutamiento." },
  ],
} as const;
