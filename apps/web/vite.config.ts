import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type ProxyOptions } from "vite";

export default defineConfig(({ mode }) => {
const fileEnv = loadEnv(mode, new URL("../..", import.meta.url).pathname, "");
const apiTarget = process.env["API_PROXY_TARGET"] ?? fileEnv["API_PROXY_TARGET"] ?? "http://127.0.0.1:3001";
const apiProxy: Record<string, ProxyOptions> = {
  "/api": {
    target: apiTarget,
    changeOrigin: false,
  },
};

return {
  plugins: [
    tanstackRouter({ target: "react", routesDirectory: "./src/routes", generatedRouteTree: "./src/routeTree.gen.ts", quoteStyle: "double", semicolons: true }),
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      "@agentlab/ui": new URL("../../packages/ui/src", import.meta.url).pathname,
    },
  },
  server: { proxy: apiProxy },
  preview: { proxy: apiProxy },
};
});
