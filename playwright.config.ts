import { defineConfig } from "@playwright/test";

/**
 * Deterministic UI regression net (Layer A, browser half).
 * Run with: npm run test:e2e
 * Starts Vite on a fixed port and runs offline — no backend, no connectors.
 */
export default defineConfig({
  testDir: "./tests/e2e",
  testIgnore: ["**/api-mode.spec.ts"],
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:4173",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
  },
  webServer: {
    command: "VITE_BACKEND_MODE=demo npm run dev -- --host 127.0.0.1 --port 4173 --strictPort",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
