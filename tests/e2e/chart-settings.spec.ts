import { test, expect } from "@playwright/test";

test("chart settings dialog opens from context menu and closes cleanly without blocking clicks", async ({ page }) => {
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
  const canvas = page.locator("canvas").first();
  await expect(canvas).toBeVisible({ timeout: 30_000 });

  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2, { button: "right" });

  const menuItem = page.getByRole("menuitem", { name: /Chart Settings/i });
  await expect(menuItem).toBeVisible();
  await menuItem.click();

  const dialog = page.getByRole("dialog", { name: /Chart Settings/i });
  await expect(dialog).toBeVisible();

  // Switch to Colors tab and verify ColorPicker popover inside Dialog is interactive
  await dialog.getByRole("button", { name: "Colors", exact: true }).click();
  const swatchBtn = dialog.getByTitle("Select color").first();
  await swatchBtn.click();
  const paletteColor = page.locator("button[title='#2962ff']").first();
  await expect(paletteColor).toBeVisible();
  await paletteColor.click({ timeout: 3000 });
  await page.keyboard.press("Escape");

  await dialog.getByRole("button", { name: "Ok", exact: true }).click();
  await expect(dialog).toBeHidden();

  const getBodyPointerState = () =>
    page.evaluate(() => ({
      pointerEvents: document.body.style.pointerEvents,
      computedPointerEvents: getComputedStyle(document.body).pointerEvents,
      scrollLocked: document.body.getAttribute("data-scroll-locked"),
    }));

  expect((await getBodyPointerState()).computedPointerEvents).not.toBe("none");

  await page.getByRole("button", { name: "5m", exact: true }).click({ timeout: 3000 });
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("trading_timeframe")))
    .toBe("5m");

  // Re-open via context menu and close with Escape & X button to ensure all close paths restore pointer events
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2, { button: "right" });
  await page.getByRole("menuitem", { name: /Chart Settings/i }).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect((await getBodyPointerState()).computedPointerEvents).not.toBe("none");

  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2, { button: "right" });
  await page.getByRole("menuitem", { name: /Chart Settings/i }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect((await getBodyPointerState()).computedPointerEvents).not.toBe("none");

  await page.getByRole("button", { name: "1m", exact: true }).click({ timeout: 3000 });
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("trading_timeframe")))
    .toBe("1m");
});
