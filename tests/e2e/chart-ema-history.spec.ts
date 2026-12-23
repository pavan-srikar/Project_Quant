import { test, expect } from "@playwright/test";

test("chart with EMA stays anchored without jumping when forward history chunks load", async ({ page }) => {
  const hourSec = 3600;
  const nowSec = Math.floor(Date.now() / 1000);
  // Align to exact hour boundary 2500h ago -> now
  const alignedNow = Math.floor(nowSec / hourSec) * hourSec;
  const totalBars = 2500;
  const startSec = alignedNow - (totalBars - 1) * hourSec;
  const allCandles = Array.from({ length: totalBars }, (_, i) => {
    const t = startSec + i * hourSec;
    return {
      time: t,
      timestamp: t * 1000,
      open: 50000 + Math.sin(i / 20) * 500,
      high: 50100 + Math.sin(i / 20) * 500,
      low: 49900 + Math.sin(i / 20) * 500,
      close: 50020 + Math.sin(i / 20) * 500,
      volume: 10,
    };
  });

  const forwardRequests: string[] = [];

  await page.route(/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/api\//, async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    if (pathname.includes("/api/instruments")) {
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
    if (pathname.includes("/api/market/candles")) {
      const startMs = url.searchParams.get("start_ms");
      const endMs = url.searchParams.get("end_ms");
      const limit = Number(url.searchParams.get("limit") || "1000");

      if (startMs && endMs) {
        const s = Number(startMs);
        const e = Number(endMs);
        if (s > startSec * 1000 + 500 * hourSec * 1000) {
          forwardRequests.push(url.search);
        }
        const slice = allCandles
          .filter((c) => c.timestamp >= s && c.timestamp <= e)
          .slice(0, limit);
        return route.fulfill({
          json: {
            candles: slice,
            metadata: { isPartial: false, backfillQueued: false, historicalCoverageStart: startSec },
          },
        });
      }

      // Initial load: return oldest 1000 bars so scrolling right triggers forward pagination
      const initialSlice = allCandles.slice(0, 1000);
      return route.fulfill({
        json: {
          candles: initialSlice,
          metadata: { isPartial: false, backfillQueued: false, historicalCoverageStart: startSec },
        },
      });
    }
    if (pathname.includes("/api/paper/accounts")) {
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
    if (pathname.includes("/api/paper/fills") || pathname.includes("/api/paper/closed-positions") || pathname.includes("/api/paper/ledger")) {
      return route.fulfill({ json: { data: [], total: 0, page: 1, pageSize: 50, totalPages: 1 } });
    }
    if (pathname.includes("/api/paper/orders") || pathname.includes("/api/paper/positions") || pathname.includes("/api/persistence/drawings") || pathname.includes("/api/persistence/chart-templates") || pathname.includes("/api/scripts") || pathname.includes("/api/backtests")) {
      return route.fulfill({ json: [] });
    }
    if (pathname.includes("/api/health")) {
      return route.fulfill({ json: { status: "ok", database: "ok" } });
    }
    return route.fulfill({ json: {} });
  });

  await page.addInitScript(() => {
    localStorage.setItem("trading_timeframe", "1h");
  });

  await page.goto("/");
  await expect(page.getByText(/Loading Project_Quant/)).toBeHidden({ timeout: 30_000 });
  const canvas = page.locator("canvas").first();
  await expect(canvas).toBeVisible({ timeout: 30_000 });

  // Enable EMA via the Indicators toolbar menu
  await page.getByRole("button", { name: /Indicators/i }).click();
  await page.getByText("Exponential Moving Average", { exact: false }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByText("EMA", { exact: false }).first()).toBeVisible();

  // Trigger a small pan right at the end of the 1000-bar window to load 1 forward chunk
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  const cx = box!.x + box!.width / 2;
  const cy = box!.y + box!.height / 2;

  await page.mouse.move(cx, cy);
  await page.mouse.down();
  // Drag leftwards by 150px to pan forward (right) past the edge
  await page.mouse.move(cx - 150, cy, { steps: 5 });

  // Wait briefly while forward chunk arrives during drag, then release
  await expect.poll(() => forwardRequests.length, { timeout: 5000 }).toBeGreaterThanOrEqual(1);
  const lrDuringDrag = await page.evaluate(() => (window as any).__mainChart?.timeScale().getVisibleLogicalRange());
  await page.mouse.up();

  // Give effects + RAF + forwardTimer (200ms) time to settle
  await page.waitForTimeout(500);
  const lrAfterSettle = await page.evaluate(() => (window as any).__mainChart?.timeScale().getVisibleLogicalRange());

  // The camera must stay near the ~1000-bar boundary and NOT teleport +1000 bars or auto-chain!
  expect(lrAfterSettle).not.toBeNull();
  expect(Math.abs(lrAfterSettle.to - lrDuringDrag.to)).toBeLessThan(20);
  expect(lrAfterSettle.to).toBeLessThan(1100);
  expect(forwardRequests.length).toBe(1);
});
