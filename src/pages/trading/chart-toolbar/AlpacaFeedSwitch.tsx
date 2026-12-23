import { Button } from "@/components/ui/button";
import { useFeedStatusStore } from "../../../services/stores/feedStatusStore.ts";
import { cn } from "@/lib/utils";

interface AlpacaFeedSwitchProps {
  selectedSymbol: string;
  symbolInfo?: { venue?: string; category?: string };
}

export function AlpacaFeedSwitch({ selectedSymbol, symbolInfo }: AlpacaFeedSwitchProps) {
  const mode = useFeedStatusStore((s) => s.alpacaFeedMode);
  const setMode = useFeedStatusStore((s) => s.setAlpacaFeedMode);

  const isUsEquity =
    symbolInfo?.venue === "alpaca_stocks" ||
    (symbolInfo?.category === "EQUITIES" && !selectedSymbol.includes("."));

  if (!isUsEquity) {
    return null;
  }

  return (
    <div className="flex h-8 items-center gap-1 rounded-md bg-secondary border border-border px-1.5 py-0.5 text-xs">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => setMode("iex")}
        className={cn(
          "h-6 px-1.5 text-2xs font-medium",
          mode === "iex"
            ? "bg-primary text-primary-foreground hover:bg-primary/90"
            : "text-muted-foreground hover:text-foreground",
        )}
        title="Real-time IEX exchange feed (~2-3% US market volume)"
      >
        Live (IEX)
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => setMode("sip")}
        className={cn(
          "h-6 px-1.5 text-2xs font-medium",
          mode === "sip"
            ? "bg-warning/15 text-warning border border-warning/30 hover:bg-warning/20"
            : "text-muted-foreground hover:text-foreground",
        )}
        title="Full consolidated SIP tape since 2016 (15-min mandatory free delay)"
      >
        SIP (15m Delay)
      </Button>
    </div>
  );
}
