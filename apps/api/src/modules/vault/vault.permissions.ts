export const vaultPermissions = {
  category: "secretos",
  actions: [
    { code: "ver", description: "Ver metadatos de secretos (nunca el valor)." },
    { code: "crear", description: "Registrar un secreto cifrado." },
    { code: "rotar", description: "Rotar un secreto creando una nueva versión." },
    { code: "probar", description: "Probar que un secreto se puede descifrar." },
    { code: "revocar", description: "Revocar un secreto sin repositorios vinculados." },
  ],
} as const;
