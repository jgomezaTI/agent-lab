import { defineConfig } from "@playwright/test";

const fixedDate = "2026-01-15";
// Spec 018: the opted-in shell screens render the built SPA with a mocked API (no backend).
const visualPort = 4319;

export default defineConfig({
  testDir: "./e2e/visual",
  timeout: 30_000,
  retries: 0,
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: "disabled" } },
  use: {
    baseURL: `http://127.0.0.1:${String(visualPort)}`,
    viewport: { width: 1280, height: 800 },
    screenshot: "off",
    video: "off",
    trace: "off",
    timezoneId: "UTC",
    locale: "es-CL",
    contextOptions: { reducedMotion: "reduce" },
  },
  webServer: {
    // CI builds once in its own step and sets VISUAL_PREBUILT=1, so the compare step only previews.
    command: `sh -c 'if [ "$VISUAL_PREBUILT" != 1 ]; then pnpm exec vite build; fi; exec pnpm exec vite preview --host 127.0.0.1 --port ${String(visualPort)} --strictPort'`,
    url: `http://127.0.0.1:${String(visualPort)}/`,
    timeout: 120_000,
  },
  metadata: { fixedDate },
});
