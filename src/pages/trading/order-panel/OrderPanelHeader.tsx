import { Volume2, VolumeX, Zap } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { PanelHeader } from "@/components/ui/panel-header";

export interface OrderPanelHeaderProps {
  symbol: string;
  soundMuted?: boolean;
  onToggleMute?: () => void;
  oneClick?: boolean;
  onToggleOneClick?: () => void;
}

export function OrderPanelHeader({
  symbol,
  soundMuted,
  onToggleMute,
  oneClick,
  onToggleOneClick,
}: OrderPanelHeaderProps) {
  return (
    <PanelHeader
      title={
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-foreground">Order</span>
          <span className="font-bold text-sm text-foreground">{symbol}</span>
        </div>
      }
      actions={
        <>
          <IconButton
            variant="outline"
            size="sm"
            active={!soundMuted}
            onClick={onToggleMute}
            title={soundMuted ? "Unmute trade sounds" : "Mute trade sounds"}
          >
            {soundMuted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
          </IconButton>
          <Button
            variant="outline"
            size="sm"
            className={cn(
              "gap-1 px-1.5 text-2xs font-semibold",
              oneClick
                ? "border-buy/40 bg-buy/15 text-buy hover:bg-buy/20 hover:text-buy"
                : "text-muted-foreground",
            )}
            onClick={onToggleOneClick}
            title="One-click trading: skip confirmation for market orders"
          >
            <Zap className="h-3 w-3" />
            1-Click
          </Button>
        </>
      }
    />
  );
}
