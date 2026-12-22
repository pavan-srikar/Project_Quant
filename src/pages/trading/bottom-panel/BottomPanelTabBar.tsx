import { useRef } from "react";
import { ChevronDown, ChevronUp, type LucideIcon } from "lucide-react";
import { formatCurrency, cn } from "@/lib/utils";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { BottomPanelTab } from "./types";

export interface TabItem {
  key: BottomPanelTab;
  label: string;
  icon: LucideIcon;
  count?: number;
}

export interface BottomPanelTabBarProps {
  tab: BottomPanelTab;
  onTabChange: (t: BottomPanelTab) => void;
  tabs: TabItem[];
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
  totalPnl: number;
  openPositionCount: number;
  onCloseAll: () => void;
  isClosingAllPending: boolean;
  isFeedConnected: boolean;
  activeAccountLabel?: string | null;
}

export function BottomPanelTabBar({
  tab,
  onTabChange,
  tabs,
  isCollapsed = false,
  onToggleCollapse,
  totalPnl,
  openPositionCount,
  onCloseAll,
  isClosingAllPending,
  isFeedConnected,
  activeAccountLabel,
}: BottomPanelTabBarProps) {
  const tabAtMouseDown = useRef(tab);
  return (
    <Tabs
      value={tab}
      onValueChange={(v) => onTabChange(v as BottomPanelTab)}
      onMouseDownCapture={() => {
        tabAtMouseDown.current = tab;
      }}
      className="shrink-0 flex items-center gap-1 px-3 py-1.5 border-t border-border bg-card text-xs overflow-x-auto no-scrollbar"
    >
      <TabsList className="bg-transparent p-0 h-auto gap-1 shrink-0">
        {tabs.map((t) => (
          <TabsTrigger
            key={t.key}
            value={t.key}
            onClick={() => {
              if (tabAtMouseDown.current === t.key) onTabChange(t.key);
            }}
            title={tab === t.key ? (isCollapsed ? "Click to expand" : "Click to collapse") : t.label}
            className={cn(
              "flex items-center gap-1.5 px-3 py-1 rounded-md shrink-0 whitespace-nowrap text-xs transition-colors",
              tab === t.key
                ? isCollapsed
                  ? "data-[state=active]:bg-primary/20 data-[state=active]:text-primary data-[state=active]:shadow-none border border-primary/40 font-semibold"
                  : "data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-sm font-semibold"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <t.icon className="h-3.5 w-3.5" />
            <span className="hidden md:inline">{t.label}</span>
            {t.count !== undefined && t.count > 0 && (
              <span
                className={cn(
                  "rounded-full px-1.5 text-[9px] font-bold",
                  tab === t.key && !isCollapsed
                    ? "bg-primary-foreground/20 text-primary-foreground"
                    : "bg-muted text-foreground",
                )}
              >
                {t.count}
              </span>
            )}
          </TabsTrigger>
        ))}
      </TabsList>

      {tab === "positions" && openPositionCount > 0 && (
        <div className="ml-auto flex items-center gap-2">
          <span
            className={cn(
              "font-mono text-xs font-bold",
              totalPnl >= 0 ? "text-buy" : "text-sell",
            )}
          >
            P&L: {totalPnl >= 0 ? "+" : ""}
            {formatCurrency(totalPnl)}
          </span>
          <button
            onClick={onCloseAll}
            className="px-2 py-0.5 text-[10px] font-bold rounded bg-sell/15 text-sell hover:bg-sell hover:text-primary-foreground border border-sell/30 transition-colors disabled:opacity-50"
            disabled={isClosingAllPending || !isFeedConnected}
          >
            Close All
          </button>
        </div>
      )}

      {/* Right side controls: Account info + Collapse/Expand button */}
      <div className="ml-auto flex items-center gap-1.5 shrink-0 pl-2">
        {activeAccountLabel &&
          (tab === "positions" || tab === "orders" || tab === "history" || tab === "indicators") &&
          !(tab === "positions" && openPositionCount > 0) && (
            <span className="text-[10px] text-muted-foreground font-mono px-1">
              {activeAccountLabel}
            </span>
          )}

        {onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            className="flex items-center justify-center p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
            title={isCollapsed ? "Expand panel" : "Collapse panel"}
          >
            {isCollapsed ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>
        )}
      </div>
    </Tabs>
  );
}
