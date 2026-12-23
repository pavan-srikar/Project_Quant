import {
  Check,
  ChevronDown,
  Search,
  Settings,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import type { ChartType } from "../../../hooks/useChartPreferences.ts";
import { cn } from "../../../lib/utils.ts";
import { ChartTypeSettingsModal } from "./ChartTypeSettingsModal.tsx";
import { CHART_TYPE_OPTIONS, type ChartTypeOption } from "./chartTypeOptions.tsx";
import type { ToolbarSymbolItem } from "./types.ts";

export interface SymbolAndChartTypeCapsuleProps {
  selectedSymbol: string;
  symbols: ToolbarSymbolItem[];
  onSymbolChange: (s: string) => void;
  onOpenSymbolSearch?: () => void;
  chartType?: ChartType;
  onChangeChartType?: (type: ChartType) => void;
}

export function SymbolAndChartTypeCapsule({
  selectedSymbol,
  symbols,
  onSymbolChange,
  onOpenSymbolSearch,
  chartType = "candles",
  onChangeChartType,
}: SymbolAndChartTypeCapsuleProps) {
  const [isChartTypeOpen, setIsChartTypeOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<ChartType>("heatmap");
  const [showSymbolSearch, setShowSymbolSearch] = useState(false);
  const [symbolFilter, setSymbolFilter] = useState("");

  const chartTypeRef = useRef<HTMLDivElement>(null);
  const symbolSearchRef = useRef<HTMLDivElement>(null);

  const activeOption: ChartTypeOption =
    CHART_TYPE_OPTIONS.find((opt) => opt.type === chartType) ?? CHART_TYPE_OPTIONS[0]!;
  const ActiveIcon = activeOption.icon;

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (chartTypeRef.current && !chartTypeRef.current.contains(e.target as Node)) {
        setIsChartTypeOpen(false);
      }
      if (symbolSearchRef.current && !symbolSearchRef.current.contains(e.target as Node)) {
        setShowSymbolSearch(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setIsChartTypeOpen(false);
        setShowSymbolSearch(false);
      }
    }
    if (isChartTypeOpen || showSymbolSearch) {
      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("keydown", handleKeyDown);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isChartTypeOpen, showSymbolSearch]);

  const filteredSymbols = symbols.filter(
    (s) =>
      s.name.toLowerCase().includes(symbolFilter.toLowerCase()) ||
      (s.category || "").toLowerCase().includes(symbolFilter.toLowerCase()),
  );

  return (
    <>
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Unified Capsule (TradingView layout inspiration) */}
        <div className="flex items-center h-9 rounded-lg bg-card border border-border px-1 py-0.5 transition-colors">
          {/* Symbol Trigger Button */}
          <div ref={symbolSearchRef} className="relative h-full flex items-center">
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                if (onOpenSymbolSearch) {
                  onOpenSymbolSearch();
                } else {
                  setShowSymbolSearch((v) => !v);
                }
              }}
              title="Search symbol (Alt+S)"
              className="flex items-center justify-center h-full min-w-[76px] sm:min-w-[84px] px-3 text-xs sm:text-sm font-bold tracking-tight text-foreground select-none"
            >
              <span>{selectedSymbol}</span>
            </Button>

            {/* Fallback Inline Search Dropdown (only when onOpenSymbolSearch is not provided) */}
            {showSymbolSearch && (
              <div className="absolute top-full left-0 z-50 mt-1.5 w-64 bg-card border border-border rounded-lg shadow-panel overflow-hidden">
                <div className="flex items-center gap-2 px-3 py-2 border-b border-border bg-background">
                  <Search className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  <Input
                    autoFocus
                    placeholder="Search symbols..."
                    value={symbolFilter}
                    onChange={(e) => setSymbolFilter(e.target.value)}
                    className="h-6 flex-1 border-0 bg-transparent px-0 text-xs focus-visible:ring-0"
                  />
                  {symbolFilter && (
                    <IconButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setSymbolFilter("")}
                      aria-label="Clear search"
                    >
                      <X />
                    </IconButton>
                  )}
                </div>
                <div className="max-h-60 overflow-y-auto divide-y divide-border-subtle">
                  {filteredSymbols.map((s) => (
                    <Button
                      type="button"
                      key={s.id || s.name}
                      variant="ghost"
                      onClick={() => {
                        onSymbolChange(s.name);
                        setShowSymbolSearch(false);
                        setSymbolFilter("");
                      }}
                      className={cn(
                        "w-full justify-between h-auto px-3 py-2 text-xs rounded-none font-normal text-left",
                        s.name === selectedSymbol && "bg-muted border-l-2 border-primary",
                      )}
                    >
                      <span className="font-semibold text-foreground">{s.name}</span>
                      <span className="text-muted-foreground text-2xs">{s.category}</span>
                    </Button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Thin Vertical Separator inside Capsule */}
          <div className="h-4 w-px bg-border mx-1" />

          {/* Chart Type Icon Button */}
          <div ref={chartTypeRef} className="relative h-full flex items-center">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setIsChartTypeOpen((prev) => !prev)}
              title={`Chart Type: ${activeOption.label}`}
              className={cn(
                "flex items-center gap-1.5 h-full px-2 text-xs select-none",
                isChartTypeOpen
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:bg-surface-hover hover:text-foreground",
              )}
            >
              <ActiveIcon className="text-muted-foreground" />
              <ChevronDown
                className={cn(
                  "text-muted-foreground transition-transform",
                  isChartTypeOpen && "rotate-180",
                )}
              />
            </Button>

            {/* Chart Visualization Dropdown (Clean, without individual gear icons) */}
            {isChartTypeOpen && (
              <div className="absolute left-0 top-full mt-1.5 w-60 rounded-md bg-card border border-border shadow-panel py-1 z-50">
                <div className="px-2.5 py-1 text-2xs font-semibold tracking-wider text-muted-foreground uppercase border-b border-border">
                  Chart Visualization
                </div>
                <div className="py-1">
                  {CHART_TYPE_OPTIONS.map((opt) => {
                    const isSelected = opt.type === chartType;
                    const OptionIcon = opt.icon;
                    return (
                      <div
                        key={opt.type}
                        onClick={() => {
                          onChangeChartType?.(opt.type);
                          setIsChartTypeOpen(false);
                        }}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer group ${
                          isSelected
                            ? "bg-accent-soft text-accent font-semibold"
                            : "text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <OptionIcon className="w-4 h-4 shrink-0 text-muted-foreground group-hover:text-foreground" />
                          <div className="flex flex-col">
                            <span>{opt.label}</span>
                            <span className="text-2xs text-muted-foreground font-normal leading-tight">
                              {opt.description}
                            </span>
                          </div>
                        </div>
                        {isSelected && (
                          <Check className="w-3.5 h-3.5 text-accent shrink-0" />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Quick Settings Gear Button before Timeframe Selector */}
        <IconButton
          type="button"
          variant="outline"
          size="lg"
          onClick={() => {
            setSettingsTab(chartType === "candles" ? "heatmap" : chartType);
            setIsSettingsOpen(true);
          }}
          title="Configure Chart Visualization Settings"
          aria-label="Configure Chart Visualization Settings"
          className="h-9 w-9 rounded-lg"
        >
          <Settings />
        </IconButton>
      </div>

      {/* Chart Type Settings Modal */}
      <ChartTypeSettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        initialTab={settingsTab}
      />
    </>
  );
}
