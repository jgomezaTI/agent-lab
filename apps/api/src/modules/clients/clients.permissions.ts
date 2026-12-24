const RESERVED_HARD_DELETE = "Borrado definitivo (reservado, sin endpoint).";

export const clientsPermissions = {
  category: "clients",
  actions: [
    { code: "ver", description: "Listar y ver clientes del propio alcance." },
    { code: "crear", description: "Crear clientes." },
    { code: "editar", description: "Editar nombre o estado de un cliente." },
    { code: "eliminar", description: "Eliminar (soft delete) un cliente." },
    { code: "restaurar", description: "Restaurar un cliente eliminado." },
    { code: "eliminar_permanente", description: RESERVED_HARD_DELETE, reserved: true },
  ],
} as const;

export const productsPermissions = {
  category: "productos",
  actions: [
    { code: "ver", description: "Listar productos del propio alcance." },
    { code: "crear", description: "Crear productos de un cliente." },
    { code: "editar", description: "Editar nombre o stack de un producto." },
    { code: "eliminar", description: "Eliminar (soft delete) un producto." },
    { code: "restaurar", description: "Restaurar un producto eliminado." },
    { code: "eliminar_permanente", description: RESERVED_HARD_DELETE, reserved: true },
  ],
} as const;

export const repositoriesPermissions = {
  category: "repositorios",
  actions: [
    { code: "ver", description: "Listar repositorios y snapshots de escaneo." },
    { code: "crear", description: "Registrar repositorios." },
    { code: "editar", description: "Editar ramas, rutas o secreto de un repositorio." },
    { code: "eliminar", description: "Eliminar (soft delete) un repositorio." },
    { code: "restaurar", description: "Restaurar un repositorio eliminado." },
    { code: "provisionar", description: "Crear e inicializar repositorios MCP privados en GitHub." },
    { code: "eliminar_permanente", description: RESERVED_HARD_DELETE, reserved: true },
  ],
} as const;
