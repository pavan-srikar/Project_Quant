import {
  Activity,
  AlignCenter,
  CalendarDays,
  Clock,
  Crosshair,
  Info,
  type LucideIcon,
  SlidersHorizontal,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../../../lib/utils.ts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";

const CHART_PLUGIN_ITEMS = [
  { id: "crosshair", icon: Crosshair, label: "Crosshair Highlight" },
  { id: "session", icon: Clock, label: "Session Highlighting" },
  { id: "session-breaks", icon: CalendarDays, label: "Session Breaks" },
  { id: "bands", icon: AlignCenter, label: "Bands Indicator" },
  { id: "tooltip", icon: Info, label: "OHLCV Tooltip" },
  { id: "delta-tooltip", icon: Activity, label: "Delta Tooltip" },
] satisfies Array<{ id: string; icon: LucideIcon; label: string }>;

export interface PluginsDropdownProps {
  activePlugins: string[];
  onTogglePlugin: (id: string) => void;
}

export function PluginsDropdown({
  activePlugins,
  onTogglePlugin,
}: PluginsDropdownProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  const isActive = activePlugins.length > 0;

  return (
    <div ref={containerRef} className="relative">
      <IconButton
        type="button"
        variant="ghost"
        size="md"
        active={isActive}
        onClick={() => setOpen((v) => !v)}
        title="Chart Plugins"
        className="w-auto gap-1 px-1.5"
      >
        <SlidersHorizontal className="h-3.5 w-3.5" />
        {isActive && (
          <Badge className="rounded-full px-1.5 py-0 text-2xs font-bold">
            {activePlugins.length}
          </Badge>
        )}
      </IconButton>

      {open && (
        <div className="absolute top-full left-0 z-50 mt-1 min-w-[200px] rounded-lg border border-border bg-card py-1.5 shadow-panel">
          {CHART_PLUGIN_ITEMS.map(({ id, icon: Icon, label }) => {
            const isOn = activePlugins.includes(id);
            return (
              <Button
                key={id}
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onTogglePlugin(id)}
                className={cn(
                  "w-full justify-start gap-2.5 px-3 text-left text-xs font-medium text-foreground hover:bg-surface-hover hover:text-foreground",
                  isOn && "bg-accent-soft hover:bg-accent-soft",
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="flex-1">{label}</span>
                {isOn && <span className="text-2xs text-accent font-bold">ON</span>}
              </Button>
            );
          })}
        </div>
      )}
    </div>
  );
}
