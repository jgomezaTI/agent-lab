import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@agentlab/ui": new URL("../../packages/ui/src", import.meta.url).pathname,
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.spec.ts", "src/**/*.test.tsx"],
    coverage: { exclude: ["**/.specify/reference/**"] },
  },
});
