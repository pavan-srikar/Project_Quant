import { test, expect } from "@playwright/test";

/**
 * Deterministic UI smoke test (Layer A, browser half):
 * Mocks `/api/*` HTTP boundary cleanly in Playwright (no fake data bundled in `src/`).
 */
const BENIGN_CONSOLE = [
  /Failed to load resource/i,
  /net::ERR_/i,
  /ERR_CONNECTION_REFUSED/i,
  /WebSocket connection/i,
];

test("boots into the terminal and core surfaces render without crashing", async ({ page }) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  const nowSec = Math.floor(Date.now() / 1000) - 3600;
  const candles = Array.from({ length: 60 }, (_, i) => ({
    time: nowSec + i * 60,
    timestamp: (nowSec + i * 60) * 1000,
    open: 50000 + i,
    high: 50010 + i,
    low: 49990 + i,
    close: 50005 + i,
    volume: 1.5,
  }));

  await page.route(/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/api\//, async (route) => {
    const url = route.request().url();
    if (url.includes("/api/instruments")) {
      return route.fulfill({
        json: [
          {
            id: "binance_spot:BTCUSDT",
            display_symbol: "BTCUSD",
            venue: "binance_spot",
            venue_symbol: "BTCUSDT",
            asset_class: "crypto",
            base_asset: "BTC",
            quote_asset: "USDT",
            tick_size: 0.01,
            step_size: 0.00001,
            min_notional: 10,
            taker_fee_bps: 10,
            is_active: true,
            extra_json: { displayName: "Bitcoin", market: "spot" },
          },
        ],
      });
    }
    if (url.includes("/api/market/candles")) {
      return route.fulfill({
        json: { candles, metadata: { isPartial: false, backfillQueued: false, historicalCoverageStart: nowSec } },
      });
    }
    if (url.includes("/api/paper/accounts")) {
      return route.fulfill({
        json: [
          {
            id: "00000000-0000-0000-0000-000000000001",
            userId: "local-trader",
            templateId: "spot-v1",
            label: "Spot Paper (FillCore)",
            status: "ACTIVE",
            balance: 10000,
            equity: 10000,
            margin: 0,
            freeMargin: 10000,
            phase: "SPOT",
            startDate: new Date(0).toISOString(),
            createdAt: new Date(0).toISOString(),
            updatedAt: new Date(0).toISOString(),
            isHftMode: false,
          },
        ],
      });
    }
    if (url.includes("/api/paper/fills") || url.includes("/api/paper/closed-positions") || url.includes("/api/paper/ledger")) {
      return route.fulfill({ json: { data: [], total: 0, page: 1, pageSize: 50, totalPages: 1 } });
    }
    if (url.includes("/api/paper/orders") || url.includes("/api/paper/positions") || url.includes("/api/persistence/drawings") || url.includes("/api/persistence/chart-templates") || url.includes("/api/scripts") || url.includes("/api/backtests")) {
      return route.fulfill({ json: [] });
    }
    if (url.includes("/api/health")) {
      return route.fulfill({ json: { status: "ok", database: "ok" } });
    }
    return route.fulfill({ json: {} });
  });

  await page.goto("/");
  await expect(page.getByText(/Loading Project_Quant/)).toBeHidden({ timeout: 30_000 });
  await expect(page.locator("canvas").first()).toBeVisible({ timeout: 30_000 });

  const symbolButton = page.locator("button", { hasText: "BTCUSD" }).first();
  await expect(symbolButton).toBeVisible();

  await page.getByRole("button", { name: "5m", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("trading_timeframe")))
    .toBe("5m");
  await page.getByRole("button", { name: "1m", exact: true }).click();

  for (const tab of ["Indicators", "Positions", "Orders", "Trade History"]) {
    await expect(page.getByRole("tab", { name: tab, exact: true }).first()).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "Backtester", exact: true }).first()).toBeVisible();

  await expect(page.getByTestId("tab-all")).toBeVisible();
  await symbolButton.click();
  await expect(page.getByPlaceholder(/Search crypto symbols/)).toBeVisible();
  await page.keyboard.press("Escape");

  expect(pageErrors).toEqual([]);
  const unexpected = consoleErrors.filter((e) => !BENIGN_CONSOLE.some((re) => re.test(e)));
  expect(unexpected).toEqual([]);
});
