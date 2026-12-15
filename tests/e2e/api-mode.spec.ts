import { expect, test } from "@playwright/test";

test("boots in VITE_BACKEND_MODE=api against FastAPI + Postgres without errors", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  // Verify FastAPI proxy serves /api/health and /api/instruments directly
  const healthRes = await page.request.get("/api/health");
  expect(healthRes.ok()).toBe(true);
  expect(await healthRes.json()).toEqual({ status: "ok", database: "ok" });

  const instRes = await page.request.get("/api/instruments");
  expect(instRes.ok()).toBe(true);
  const instruments = (await instRes.json()) as Array<{ display_symbol: string; id: string }>;
  expect(instruments.some((i) => i.id === "binance_spot:BTCUSDT")).toBe(true);

  await page.goto("/");
  await expect(page.getByText(/Loading Project_Quant/)).toBeHidden({ timeout: 30_000 });
  await expect(page.locator("canvas").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("button", { hasText: "BTCUSD" }).first()).toBeVisible();

  // Verify timeframe switch updates & persists cleanly in API mode
  await page.getByRole("button", { name: "1h", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("trading_timeframe")))
    .toBe("1h");

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
