import { expect, test } from "@playwright/test";

test("full-stack Spot market order, partial close, reload persistence & Backtester UI", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  // Ensure clean starting paper positions before E2E
  await page.request.post("/api/paper/positions/close-all");

  await page.goto("/");
  await expect(page.getByText(/Loading Project_Quant/)).toBeHidden({ timeout: 30_000 });
  await expect(page.locator("canvas").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("button", { hasText: "BTCUSD" }).first()).toBeVisible();

  // 1. Place Spot MARKET BUY order through PaperBroker API & verify Positions tab updates
  const buyRes = await page.request.post("/api/paper/orders", {
    data: {
      accountId: "00000000-0000-0000-0000-000000000001",
      symbol: "BTCUSD",
      side: "BUY",
      type: "MARKET",
      quantity: 0.05,
    },
  });
  expect(buyRes.ok()).toBe(true);

  await page.getByRole("button", { name: /^Positions/ }).first().click();
  await expect(page.getByText("BTCUSD").first()).toBeVisible();

  // 2. Partial close 0.02 and reload page -> Postgres persists remaining 0.03
  const posList = (await (await page.request.get("/api/paper/positions")).json()) as Array<{
    id: string;
    quantity: number;
  }>;
  expect(posList).toHaveLength(1);
  const partialRes = await page.request.post(`/api/paper/positions/${posList[0]!.id}/close`, {
    data: { quantity: 0.02 },
  });
  expect(partialRes.ok()).toBe(true);

  await page.reload();
  await expect(page.getByText(/Loading Project_Quant/)).toBeHidden({ timeout: 30_000 });
  await page.getByRole("button", { name: /^Positions/ }).first().click();
  await expect(page.getByText("0.03")).toBeVisible();

  // Cleanup open E2E test position
  await page.request.post("/api/paper/positions/close-all");

  // 3. Backtester view: entered from the left sidebar (replaces live chart), runs on local data
  await page.getByRole("button", { name: "Backtester" }).click();
  await expect(page.getByTestId("backtester-view")).toBeVisible();
  await expect(page.getByTestId("backtester-panel")).toBeVisible();
  // download dialog opens and closes from the backtest view header
  await page.getByTestId("open-download-data").click();
  await expect(page.getByTestId("download-data-dialog")).toBeVisible();
  await page.getByRole("button", { name: "Close download dialog" }).click();
  await expect(page.getByTestId("download-data-dialog")).toBeHidden();
  await page.getByRole("button", { name: /Run Backtest/ }).click();
  await expect(page.getByText(/status: succeeded/i)).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText("Sharpe (√365)")).toBeVisible();
  await expect(page.getByRole("button", { name: "Markers On" })).toBeVisible();

  // 4. Phase 5: Monte Carlo via fenced worker + Python Strategy AST editor + Efficient Frontier tab
  await expect(page.getByTestId("monte-carlo-card")).toBeVisible();
  await page.getByRole("button", { name: /Run Monte Carlo/ }).click();
  await expect(page.getByText("Median (P50)")).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText("95% Max DD")).toBeVisible();

  await page.getByRole("button", { name: "Python Scripts" }).click();
  await expect(page.getByTestId("python-script-modal")).toBeVisible();
  await page.getByRole("button", { name: "Validate AST" }).click();
  await expect(page.getByText(/AST allowlist & generate_signals check passed/)).toBeVisible();
  await page.getByRole("button", { name: "Close Python Editor" }).click();

  await page.getByRole("button", { name: "Efficient Frontier" }).click();
  await expect(page.getByTestId("frontier-panel")).toBeVisible();

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
