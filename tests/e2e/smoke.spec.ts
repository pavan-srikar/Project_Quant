import { test, expect } from "@playwright/test";

/**
 * Smoke test: the app boots straight into the trading terminal (no login), the
 * chart canvas and core panels render, a timeframe switch persists, symbol
 * search opens, and no uncaught exception is thrown. Runs headless and offline
 * against bundled demo data.
 */

// Expected in local dev when live feeds/backends are unreachable. Anything
// outside this list fails the run.
const BENIGN_CONSOLE = [
  /Failed to load resource/i,
  /net::ERR_/i,
  /ERR_CONNECTION_REFUSED/i,
];

test("boots into the terminal and core surfaces render without crashing", async ({ page }) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  await page.goto("/");

  // 1. Boot past the loading screen.
  await expect(page.getByText(/Loading Project_Quant/)).toBeHidden({ timeout: 30_000 });

  // 2. Chart canvas renders.
  await expect(page.locator("canvas").first()).toBeVisible({ timeout: 30_000 });

  // 3. Toolbar shows the default symbol.
  const symbolButton = page.locator("button", { hasText: "BTCUSD" }).first();
  await expect(symbolButton).toBeVisible();

  // 4. Timeframe switch persists to localStorage.
  await page.getByRole("button", { name: "5m", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("trading_timeframe")))
    .toBe("5m");
  await page.getByRole("button", { name: "1m", exact: true }).click();

  // 5. Bottom panel tabs render.
  for (const tab of ["Indicators", "Positions", "Orders", "Trade History"]) {
    await expect(page.getByRole("button", { name: tab, exact: true }).first()).toBeVisible();
  }

  // 6. Watchlist panel renders.
  await expect(page.getByTestId("tab-all")).toBeVisible();

  // 7. Symbol search opens from the toolbar.
  await symbolButton.click();
  await expect(page.getByPlaceholder(/Search crypto symbols/)).toBeVisible();
  await page.keyboard.press("Escape");

  // 8. Hard gate: zero uncaught exceptions.
  expect(pageErrors).toEqual([]);

  // 9. Soft gate: no console errors beyond offline noise.
  const unexpected = consoleErrors.filter((e) => !BENIGN_CONSOLE.some((re) => re.test(e)));
  expect(unexpected).toEqual([]);
});
