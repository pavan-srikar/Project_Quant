import { defineConfig } from "@playwright/test";

/**
 * Full-stack API-mode Playwright integration net (FastAPI + Worker + Postgres + Vite).
 * Run with: npm run test:e2e:api
 */
export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: ["**/api-mode.spec.ts"],
  timeout: 60_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:4174",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
  },
  webServer: [
    {
      command:
        "bash -c 'trap \"kill 0\" EXIT; uv run --project backend python -m worker.supervisor & QUANT_CORS_ORIGINS=http://127.0.0.1:4174,http://localhost:5173 uv run --project backend python -m api.app'",
      url: "http://127.0.0.1:8000/api/health",
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: "npm run dev -- --host 127.0.0.1 --port 4174 --strictPort",
      url: "http://127.0.0.1:4174",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
