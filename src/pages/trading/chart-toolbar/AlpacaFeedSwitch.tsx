import { useFeedStatusStore } from "../../../services/stores/feedStatusStore.ts";
import { cn } from "@/lib/utils";

interface AlpacaFeedSwitchProps {
  selectedSymbol: string;
  symbolInfo?: { venue?: string; category?: string };
}

export function AlpacaFeedSwitch({ selectedSymbol, symbolInfo }: AlpacaFeedSwitchProps) {
  const mode = useFeedStatusStore((s) => s.alpacaFeedMode);
  const setMode = useFeedStatusStore((s) => s.setAlpacaFeedMode);
  const info = useFeedStatusStore((s) => s.symbolFeeds[selectedSymbol.toUpperCase()]);

  const isUsEquity =
    symbolInfo?.venue === "alpaca_stocks" ||
    (symbolInfo?.category === "EQUITIES" && !selectedSymbol.includes("."));

  if (!isUsEquity && (!info || info.delayedMinutes === 0)) {
    return null;
  }

  return (
    <div className="flex items-center gap-1 rounded-md bg-secondary/70 border border-border px-1.5 py-0.5 text-[11px]">
      {isUsEquity && (
        <>
          <button
            type="button"
            onClick={() => setMode("iex")}
            className={cn(
              "px-1.5 py-0.5 rounded font-medium transition-colors",
              mode === "iex"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
            title="Real-time IEX exchange feed (~2-3% US market volume)"
          >
            Live (IEX)
          </button>
          <button
            type="button"
            onClick={() => setMode("sip")}
            className={cn(
              "px-1.5 py-0.5 rounded font-medium transition-colors",
              mode === "sip"
                ? "bg-warning/20 text-warning border border-warning/40"
                : "text-muted-foreground hover:text-foreground",
            )}
            title="Full consolidated SIP tape since 2016 (15-min mandatory free delay)"
          >
            SIP (15m Delay)
          </button>
        </>
      )}
      {info && info.delayedMinutes > 0 && !isUsEquity && (
        <span className="text-warning font-mono px-1">
          Delayed · {info.delayedMinutes}m
        </span>
      )}
    </div>
  );
}
