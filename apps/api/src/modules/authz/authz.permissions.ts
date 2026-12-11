export const authzPermissions = {
  category: "plataforma",
  actions: [
    {
      code: "global",
      description: "Cross-tenant administrator: CASL rules without customer conditions.",
      reserved: true,
    },
  ],
} as const;
