import { useEffect, useState } from "react";
import { AlertTriangle, Clock, X } from "lucide-react";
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

  const showDelay = Boolean(feedInfo && (feedInfo.delayedMinutes > 0 || feedInfo.depthNote));
  if (!rateLimit && !showDelay) return null;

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
          <button
            type="button"
            onClick={() => setRateLimit(null)}
            className="p-0.5 rounded hover:bg-destructive/20"
            title="Dismiss"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {showDelay && feedInfo && (
        <div
          data-testid="feed-delay-banner"
          className="flex flex-wrap items-center gap-2 px-3 py-1 bg-warning/10 border-b border-warning/30 text-warning text-[11px]"
        >
          {feedInfo.delayedMinutes > 0 && (
            <span className="flex items-center gap-1 font-medium">
              <Clock className="h-3 w-3" />
              Data delayed by {feedInfo.delayedMinutes} min ({feedInfo.feedLabel})
            </span>
          )}
          {feedInfo.depthNote && (
            <span className="text-muted-foreground font-mono">· {feedInfo.depthNote}</span>
          )}
        </div>
      )}
    </div>
  );
}
