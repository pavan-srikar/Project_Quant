import { CandlestickChart, Flame, Settings, X } from "lucide-react";
import type { ComponentType } from "react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import {
  updateChartPreferences,
  useChartPreferences,
  type ChartType,
} from "../../../hooks/useChartPreferences.ts";
import { FootprintIcon } from "./chartTypeOptions.tsx";
import { HeatmapSettingsTab } from "./HeatmapSettingsTab.tsx";
import { ColorPicker } from "../../../components/color-picker/ColorPicker";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";

export interface ChartTypeSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: ChartType;
}

const TABS: Array<{
  type: ChartType;
  label: string;
  icon: ComponentType<{ className?: string }>;
}> = [
  { type: "heatmap", label: "Liquidation Heatmap", icon: Flame },
  { type: "footprint", label: "Footprint", icon: FootprintIcon },
  { type: "candles", label: "Candles", icon: CandlestickChart },
];

export function ChartTypeSettingsModal({
  isOpen,
  onClose,
  initialTab = "heatmap",
}: ChartTypeSettingsModalProps) {
  const prefs = useChartPreferences();
  const [activeTab, setActiveTab] = useState<ChartType>(initialTab);

  useEffect(() => {
    if (isOpen) setActiveTab(initialTab);
  }, [isOpen, initialTab]);

  if (!isOpen) return null;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        hideClose
        className="max-w-md p-0 gap-0 overflow-hidden flex flex-col text-xs text-card-foreground"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-secondary/40">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-primary" />
            <DialogTitle className="text-sm font-semibold text-foreground">Chart Visualization Settings</DialogTitle>
            <DialogDescription className="sr-only">
              Configure chart visualization settings
            </DialogDescription>
          </div>
          <IconButton
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClose}
            className="shrink-0"
          >
            <X className="w-4 h-4" />
          </IconButton>
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-border bg-secondary/20">
          {TABS.map((tab) => {
            const TabIcon = tab.icon;
            return (
              <Button
                key={tab.type}
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setActiveTab(tab.type)}
                className={cn(
                  "h-auto flex-1 justify-center gap-1.5 rounded-none border-b-2 px-3 py-2.5 font-medium",
                  activeTab === tab.type
                    ? "border-primary bg-card text-foreground hover:bg-card hover:text-foreground"
                    : "border-transparent text-muted-foreground hover:bg-secondary/50 hover:text-foreground",
                )}
              >
                <TabIcon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </Button>
            );
          })}
        </div>

        {/* Tab Content */}
        <div className="p-4 space-y-4 max-h-[70vh] overflow-y-auto">
          {activeTab === "heatmap" && <HeatmapSettingsTab />}

          {activeTab === "footprint" && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex justify-between text-foreground/80">
                  <label className="font-medium">Diagonal Imbalance Ratio</label>
                  <span className="text-muted-foreground font-mono">
                    {prefs.footprintImbalanceRatio.toFixed(1)}x
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {[2.0, 2.5, 3.0, 4.0].map((ratio) => (
                    <Button
                      key={ratio}
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => updateChartPreferences({ footprintImbalanceRatio: ratio })}
                      className={cn(
                        "justify-center py-1.5 text-center",
                        prefs.footprintImbalanceRatio === ratio
                          ? "border-primary bg-accent-soft font-semibold text-accent hover:bg-accent-soft hover:text-accent"
                          : "border-border bg-secondary text-muted-foreground hover:bg-accent-soft hover:text-foreground",
                      )}
                    >
                      {ratio.toFixed(1)}x
                    </Button>
                  ))}
                </div>
                <span className="text-2xs text-muted-foreground block">
                  Highlights aggressive buy/sell diagonal volume clusters.
                </span>
              </div>

              <div className="pt-2 border-t border-border">
                <label className="flex items-center gap-2 cursor-pointer text-foreground/80">
                  <input
                    type="checkbox"
                    checked={prefs.footprintShowSummary}
                    onChange={(e) =>
                      updateChartPreferences({ footprintShowSummary: e.target.checked })
                    }
                    className="rounded-sm accent-primary"
                  />
                  <span>Show Delta & Total Volume Cards below bars</span>
                </label>
              </div>
            </div>
          )}

          {activeTab === "candles" && (
            <div className="space-y-4">
              <div className="space-y-2">
                <label className="flex items-center gap-2 cursor-pointer text-foreground/80">
                  <input
                    type="checkbox"
                    checked={prefs.showWicks}
                    onChange={(e) => updateChartPreferences({ showWicks: e.target.checked })}
                    className="rounded-sm accent-primary"
                  />
                  <span>Show Candlestick Wicks</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-foreground/80">
                  <input
                    type="checkbox"
                    checked={prefs.showCandleBorders}
                    onChange={(e) => updateChartPreferences({ showCandleBorders: e.target.checked })}
                    className="rounded-sm accent-primary"
                  />
                  <span>Show Candlestick Borders</span>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-border">
                <div className="flex items-center justify-between gap-2 rounded-sm border border-border bg-panel px-2.5 py-2">
                  <span className="text-xs text-muted-foreground">Up Candle</span>
                  <ColorPicker
                    compact
                    align="left"
                    label="Up Candle"
                    value={prefs.candleUpColor || "#d1d4dc"}
                    onChange={(v) => updateChartPreferences({ candleUpColor: v })}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 rounded-sm border border-border bg-panel px-2.5 py-2">
                  <span className="text-xs text-muted-foreground">Down Candle</span>
                  <ColorPicker
                    compact
                    align="right"
                    label="Down Candle"
                    value={prefs.candleDownColor || "#5d606b"}
                    onChange={(v) => updateChartPreferences({ candleDownColor: v })}
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 bg-secondary/40 border-t border-border flex justify-end">
          <Button type="button" onClick={onClose} className="px-4 font-medium">
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
