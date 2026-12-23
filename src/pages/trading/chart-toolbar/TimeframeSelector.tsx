import { Button } from "@/components/ui/button";
import { cn } from "../../../lib/utils.ts";
import { TIMEFRAMES, type Timeframe } from "../constants.ts";

export interface TimeframeSelectorProps {
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
}

export function TimeframeSelector({
  timeframe,
  onTimeframeChange,
}: TimeframeSelectorProps) {
  return (
    <div className="flex items-center gap-0.5 ml-1 shrink-0">
      {TIMEFRAMES.map((tf) => (
        <Button
          key={tf}
          variant={tf === timeframe ? "default" : "ghost"}
          size="sm"
          onClick={() => onTimeframeChange(tf)}
          className={cn(
            "h-8 px-2.5 text-xs font-semibold",
            tf !== timeframe && "text-muted-foreground hover:text-foreground",
          )}
        >
          {tf}
        </Button>
      ))}
    </div>
  );
}
