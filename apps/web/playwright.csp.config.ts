import { defineConfig, type PlaywrightTestConfig } from "@playwright/test";
import { chooseCspPorts } from "./e2e/csp/csp-ports";

const ports = await chooseCspPorts();
const enforcePort = String(ports.enforce);
const reportOnlyPort = String(ports.reportOnly);

const WEB_SERVER_TIMEOUT_MS = 120_000;

const config: PlaywrightTestConfig = {
  testDir: "./e2e/csp",
  fullyParallel: false,
  workers: 1,
  use: {
    locale: "es-CL",
    screenshot: "off",
    video: "off",
    trace: "off",
  },
  projects: [
    {
      name: "enforce",
      testMatch: ["csp-nonce.spec.ts", "csp-views.spec.ts"],
      use: {
        baseURL: `http://127.0.0.1:${enforcePort}`,
      },
    },
    {
      name: "report-only",
      testMatch: ["csp-report-only.spec.ts"],
      use: {
        baseURL: `http://127.0.0.1:${reportOnlyPort}`,
      },
    },
  ],
  webServer: {
    command: `pnpm exec vite build && node e2e/csp/serve-csp.mjs ${enforcePort} ${reportOnlyPort}`,
    url: `http://127.0.0.1:${enforcePort}/healthz`,
    timeout: WEB_SERVER_TIMEOUT_MS,
    reuseExistingServer: false,
  },
};

export default defineConfig(config);
