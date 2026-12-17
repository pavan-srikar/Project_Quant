import { useFeedStatusStore } from "../../../services/stores/feedStatusStore.ts";
import { getMarketSessionState } from "../marketSession.ts";

export interface MarketStatusPillProps {
  selectedSymbol: string;
  symbolInfo?: { category?: string; venue?: string };
}

export function MarketStatusPill({ selectedSymbol, symbolInfo }: MarketStatusPillProps) {
  const feedInfo = useFeedStatusStore((s) => s.symbolFeeds[selectedSymbol.toUpperCase()]);
  const session = getMarketSessionState(selectedSymbol, feedInfo, symbolInfo);

  const tooltip = [
    `${session.exchangeLabel} · ${session.marketOpen ? "Market open" : "Market closed"}`,
    `Hours: ${session.sessionHours} (${session.timezone})`,
    session.delayedMinutes > 0
      ? `Data is delayed by ${session.delayedMinutes} minutes`
      : session.hasLiveStream
        ? "Real-time live feed"
        : "No live WebSocket stream (periodic snapshot)",
  ].join("\n");

  const showMarketClosed = !session.marketOpen;
  const showDelayed = session.delayedMinutes > 0;
  const showNoLive = !showDelayed && !session.hasLiveStream;

  return (
    <span
      title={tooltip}
      data-testid="market-status-pill"
      className="inline-flex items-center gap-1 pointer-events-auto cursor-default"
    >
      {showMarketClosed ? (
        <span className="inline-flex items-center gap-1 px-1.5 py-[2px] rounded bg-[#2a2e39]/90 text-[#9ca3af] text-[10px] font-medium leading-none">
          <span className="w-1.5 h-[2px] rounded-full bg-[#9ca3af] shrink-0" />
          Closed
        </span>
      ) : (
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
            showDelayed || showNoLive ? "bg-[#e5a93c]" : "bg-[#0ecb81]"
          }`}
        />
      )}

      {showDelayed && (
        <span
          data-testid="chart-delay-pill"
          className="inline-flex items-center px-1.5 py-[2px] rounded bg-[#3b2d18]/90 text-[#e5a93c] text-[10px] font-medium leading-none"
        >
          {session.delayedMinutes} min delayed
        </span>
      )}

      {showNoLive && (
        <span className="inline-flex items-center px-1.5 py-[2px] rounded bg-[#3b2d18]/90 text-[#e5a93c] text-[10px] font-medium leading-none">
          No live stream
        </span>
      )}
    </span>
  );
}
