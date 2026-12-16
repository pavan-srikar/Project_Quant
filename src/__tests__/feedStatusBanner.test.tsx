import { describe, expect, it, beforeEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { FeedStatusBanner } from "../pages/trading/FeedStatusBanner.tsx";
import { useFeedStatusStore } from "../services/stores/feedStatusStore.ts";

describe("FeedStatusBanner", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-15T12:00:00Z"));
    useFeedStatusStore.setState({
      alpacaFeedMode: "iex",
      symbolFeeds: {},
      rateLimit: null,
    });
  });

  it("renders red 429 rate-limit countdown banner and amber delay/depth banner", () => {
    useFeedStatusStore.setState({
      rateLimit: {
        provider: "Alpaca",
        retryAfterSec: 3665,
        resetAtMs: Date.now() + 3665 * 1000,
        message: "Alpaca limit exceeded — try again in 1h 1m 5s",
      },
      symbolFeeds: {
        "RELIANCE.NS": {
          provider: "yahoo",
          feedLabel: "Yahoo Finance",
          delayedMinutes: 15,
          depthNote: "1m: 7d–30d, 1h: 2y max on Yahoo",
        },
      },
    });

    render(<FeedStatusBanner selectedSymbol="RELIANCE.NS" />);

    const rl = screen.getByTestId("rate-limit-banner");
    expect(rl).toHaveAttribute("role", "alert");
    expect(rl.textContent).toContain("Alpaca limit exceeded");
    expect(rl.textContent).toContain("1h 1m 5s");

    const delay = screen.getByTestId("feed-delay-banner");
    expect(delay.textContent).toContain("Data delayed by 15 min (Yahoo Finance)");
    expect(delay.textContent).toContain("1m: 7d–30d, 1h: 2y max on Yahoo");
    vi.useRealTimers();
  });
});
