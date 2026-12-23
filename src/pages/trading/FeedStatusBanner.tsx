import { useEffect, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { useFeedStatusStore } from "../../services/stores/feedStatusStore.ts";

function formatCountdown(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${m}m ${rem}s`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

export function FeedStatusBanner({ selectedSymbol }: { selectedSymbol: string }) {
  const rateLimit = useFeedStatusStore((s) => s.rateLimit);
  const setRateLimit = useFeedStatusStore((s) => s.setRateLimit);
  const feedInfo = useFeedStatusStore((s) => s.symbolFeeds[selectedSymbol.toUpperCase()]);
  const [remainingSec, setRemainingSec] = useState(0);

  useEffect(() => {
    if (!rateLimit) {
      setRemainingSec(0);
      return;
    }
    const tick = () => {
      const left = Math.ceil((rateLimit.resetAtMs - Date.now()) / 1000);
      if (left <= 0) {
        setRateLimit(null);
        setRemainingSec(0);
      } else {
        setRemainingSec(left);
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [rateLimit, setRateLimit]);

  const showDepth = Boolean(feedInfo?.depthNote);
  if (!rateLimit && !showDepth) return null;

  return (
    <div className="flex flex-col shrink-0">
      {rateLimit && (
        <div
          role="alert"
          data-testid="rate-limit-banner"
          className="flex items-center justify-between gap-2 px-3 py-1.5 bg-destructive/15 border-b border-destructive/40 text-destructive text-xs font-medium"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>
              {rateLimit.message} — resets in{" "}
              <span className="font-mono font-bold">{formatCountdown(remainingSec)}</span>
            </span>
          </div>
          <IconButton
            type="button"
            variant="destructive"
            size="sm"
            onClick={() => setRateLimit(null)}
            className="hover:bg-destructive/20"
            title="Dismiss"
          >
            <X className="h-3.5 w-3.5" />
          </IconButton>
        </div>
      )}

      {showDepth && feedInfo?.depthNote && (
        <div
          data-testid="feed-delay-banner"
          className="flex flex-wrap items-center gap-2 px-3 py-1 bg-warning/10 border-b border-warning/30 text-warning text-xs"
        >
          <span className="text-muted-foreground font-mono">{feedInfo.depthNote}</span>
        </div>
      )}
    </div>
  );
}
