import { ArrowUpDown, BarChart3, Layers, Maximize2 } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { ToolbarSeparator } from "@/components/ui/toolbar";
import { ToolButton } from "./ToolButton.tsx";

export interface RightPanelSelectorProps {
  rightPanel: string;
  onRightPanel: (p: "watchlist" | "order" | "dom") => void;
  showRightPanel: boolean;
  onToggleRightPanel: () => void;
}

export function RightPanelSelector({
  rightPanel,
  onRightPanel,
  showRightPanel,
  onToggleRightPanel,
}: RightPanelSelectorProps) {
  return (
    <div className="hidden md:flex items-center gap-1">
      <ToolButton
        icon={BarChart3}
        tooltip="Watchlist"
        active={showRightPanel && rightPanel === "watchlist"}
        onClick={() => onRightPanel("watchlist")}
      />
      <ToolButton
        icon={ArrowUpDown}
        tooltip="Order Panel"
        active={showRightPanel && rightPanel === "order"}
        onClick={() => onRightPanel("order")}
      />
      <ToolButton
        icon={Layers}
        tooltip="Depth of Market"
        active={showRightPanel && rightPanel === "dom"}
        onClick={() => onRightPanel("dom")}
      />
      <ToolbarSeparator />
      <IconButton
        variant="ghost"
        size="lg"
        onClick={onToggleRightPanel}
        title="Toggle right panel"
        aria-label="Toggle right panel"
      >
        <Maximize2 />
      </IconButton>
    </div>
  );
}
