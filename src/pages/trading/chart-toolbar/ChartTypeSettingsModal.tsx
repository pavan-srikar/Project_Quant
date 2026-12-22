import { CandlestickChart, Flame, Settings, X } from "lucide-react";
import type { ComponentType } from "react";
import { useEffect, useState } from "react";
import {
  updateChartPreferences,
  useChartPreferences,
  type ChartType,
} from "../../../hooks/useChartPreferences.ts";
import { FootprintIcon } from "./chartTypeOptions.tsx";
import { HeatmapSettingsTab } from "./HeatmapSettingsTab.tsx";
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
          <button
            type="button"
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground p-1 rounded hover:bg-secondary transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-border bg-secondary/20">
          {TABS.map((tab) => {
            const TabIcon = tab.icon;
            return (
              <button
                key={tab.type}
                type="button"
                onClick={() => setActiveTab(tab.type)}
                className={`flex-1 py-2.5 px-3 flex items-center justify-center gap-1.5 font-medium transition-colors border-b-2 ${
                  activeTab === tab.type
                    ? "border-primary text-foreground bg-card"
                    : "border-transparent text-muted-foreground hover:text-foreground hover:bg-secondary/50"
                }`}
              >
                <TabIcon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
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
                    <button
                      key={ratio}
                      type="button"
                      onClick={() => updateChartPreferences({ footprintImbalanceRatio: ratio })}
                      className={`py-1.5 rounded border text-center transition-colors ${
                        prefs.footprintImbalanceRatio === ratio
                          ? "bg-primary/20 border-primary text-foreground font-semibold"
                          : "bg-secondary border-border text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {ratio.toFixed(1)}x
                    </button>
                  ))}
                </div>
                <span className="text-[10px] text-muted-foreground block">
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
                    className="rounded accent-primary"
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
                    className="rounded accent-primary"
                  />
                  <span>Show Candlestick Wicks</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-foreground/80">
                  <input
                    type="checkbox"
                    checked={prefs.showCandleBorders}
                    onChange={(e) => updateChartPreferences({ showCandleBorders: e.target.checked })}
                    className="rounded accent-primary"
                  />
                  <span>Show Candlestick Borders</span>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-border">
                <div>
                  <label className="text-[11px] text-muted-foreground block mb-1">Up Candle</label>
                  <input
                    type="color"
                    value={prefs.candleUpColor || "#d1d4dc"}
                    onChange={(e) => updateChartPreferences({ candleUpColor: e.target.value })}
                    className="w-full h-8 bg-transparent cursor-pointer rounded border border-border"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-muted-foreground block mb-1">Down Candle</label>
                  <input
                    type="color"
                    value={prefs.candleDownColor || "#5d606b"}
                    onChange={(e) => updateChartPreferences({ candleDownColor: e.target.value })}
                    className="w-full h-8 bg-transparent cursor-pointer rounded border border-border"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 bg-secondary/40 border-t border-border flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-primary hover:bg-primary/90 text-primary-foreground rounded font-medium transition-colors"
          >
            Done
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
