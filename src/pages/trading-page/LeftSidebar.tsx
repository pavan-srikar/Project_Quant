import { CandlestickChart, Download, FlaskConical } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { cn } from "@/lib/utils.ts";
import type { WorkspaceMode } from "./useWorkspaceMode.ts";

interface LeftSidebarProps {
  mode: WorkspaceMode;
  onSelectMode: (mode: WorkspaceMode) => void;
}

const ITEMS = [
  {
    mode: "chart",
    label: "Live Chart",
    hint: "Switch to live markets chart",
    Icon: CandlestickChart,
    testId: "sidebar-chart-button",
  },
  {
    mode: "data",
    label: "Download Data",
    hint: "Download, upload, and manage local historical data",
    Icon: Download,
    testId: "sidebar-data-button",
  },
  {
    mode: "backtest",
    label: "Backtester",
    hint: "Open the Backtester (local data only)",
    Icon: FlaskConical,
    testId: "sidebar-backtest-button",
  },
] as const;

/** Slim left rail: Live Chart, Download Data, and Backtester workspace switches. */
export function LeftSidebar({ mode, onSelectMode }: LeftSidebarProps) {
  return (
    <aside
      className="w-11 shrink-0 flex flex-col items-center gap-1 border-r border-border bg-card py-2"
      data-testid="left-sidebar"
      aria-label="Workspace sidebar"
    >
      {ITEMS.map(({ mode: itemMode, label, hint, Icon, testId }) => {
        const active = mode === itemMode;
        return (
          <IconButton
            key={itemMode}
            type="button"
            size="lg"
            variant="ghost"
            active={active}
            onClick={() => onSelectMode(itemMode)}
            aria-label={label}
            aria-pressed={active}
            title={hint}
            data-testid={testId}
            className={cn(active && "ring-1 ring-ring")}
          >
            <Icon className="h-4 w-4" />
          </IconButton>
        );
      })}
    </aside>
  );
}
