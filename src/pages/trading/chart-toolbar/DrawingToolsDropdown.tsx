import {
  ChevronDown,
  Heart,
  type LucideIcon,
  Magnet,
  Pencil,
  Repeat,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useFavoriteDrawingTools } from "../../../hooks/useFavoriteDrawingTools.ts";
import { cn } from "../../../lib/utils.ts";
import type { DrawingLine, DrawingTool, MagnetMode } from "../constants.ts";
import { DRAWING_TOOLS_LIST } from "../drawingToolMeta.ts";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";

export interface DrawingOptionToggleProps {
  icon: LucideIcon;
  label: string;
  enabled: boolean;
  onToggle?: () => void;
}

export function DrawingOptionToggle({
  icon: Icon,
  label,
  enabled,
  onToggle,
}: DrawingOptionToggleProps) {
  if (!onToggle) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={onToggle}
      className={cn(
        "w-full justify-start gap-2.5 px-3 text-left text-xs font-medium text-foreground hover:bg-surface-hover hover:text-foreground",
        enabled && "text-accent hover:text-accent",
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="flex-1">{label}</span>
      {enabled && <span className="text-2xs text-accent font-bold">ON</span>}
    </Button>
  );
}

export interface DrawingToolsDropdownProps {
  drawingTool: DrawingTool;
  onDrawingTool: (t: DrawingTool) => void;
  drawings: DrawingLine[];
  onClearDrawings: () => void;
  magnetMode: MagnetMode;
  onCycleMagnet?: () => void;
  stayInDrawingMode: boolean;
  onToggleStayInDrawingMode?: () => void;
}

export function DrawingToolsDropdown({
  drawingTool,
  onDrawingTool,
  drawings,
  onClearDrawings,
  magnetMode,
  onCycleMagnet,
  stayInDrawingMode,
  onToggleStayInDrawingMode,
}: DrawingToolsDropdownProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const { isFavorite, toggleFavorite } = useFavoriteDrawingTools();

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

  const isActive = drawingTool !== "none";

  const handleSelect = (t: DrawingTool) => {
    onDrawingTool(drawingTool === t ? "none" : t);
    setOpen(false);
  };

  const handleClear = () => {
    onClearDrawings();
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => setOpen((v) => !v)}
        title="Drawing Tools"
        className={cn(
          "h-8 gap-1.5 px-2.5 text-xs font-medium",
          isActive || open
            ? "bg-accent-soft text-accent hover:bg-accent-soft hover:text-accent"
            : "text-muted-foreground hover:bg-accent-soft hover:text-foreground",
        )}
      >
        <Pencil className="h-3.5 w-3.5" />
        <span>Drawing Tools</span>
        <ChevronDown className={cn("h-3 w-3 opacity-60 transition-transform", open && "rotate-180")} />
      </Button>

      {open && (
        <div className="absolute top-full left-0 z-50 mt-1 min-w-[240px] max-h-[75vh] overflow-y-auto no-scrollbar rounded-lg border border-border bg-card py-1.5 shadow-panel backdrop-blur-md">
          {DRAWING_TOOLS_LIST.map(({ tool, icon: Icon, label, shortcut }) => {
            const favorited = isFavorite(tool);
            const isArmed = drawingTool === tool;
            return (
              <div
                key={tool}
                className={cn(
                  "group w-full flex items-center px-1.5 py-0.5 rounded-lg text-xs font-medium hover:bg-surface-hover text-left transition-colors select-none",
                  isArmed && "bg-accent-soft",
                )}
              >
                <IconButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  title={favorited ? `Remove ${label} from favorites` : `Add ${label} to favorites`}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    toggleFavorite(tool);
                  }}
                  className={cn(
                    "shrink-0",
                    favorited
                      ? "text-destructive hover:text-destructive"
                      : "text-muted-foreground opacity-60 group-hover:opacity-100 hover:text-destructive",
                  )}
                >
                  <Heart
                    className={cn(
                      "h-3.5 w-3.5 transition-colors",
                      favorited && "fill-destructive text-destructive",
                    )}
                  />
                </IconButton>

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => handleSelect(tool)}
                  className="flex-1 justify-start gap-2 px-1.5 py-1 text-left"
                >
                  <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-foreground" />
                  <span
                    className={cn(
                      "flex-1",
                      isArmed
                        ? "text-accent font-semibold"
                        : "text-foreground group-hover:text-foreground",
                    )}
                  >
                    {label}
                  </span>
                  {shortcut && (
                    <span className="text-2xs text-muted-foreground font-mono">{shortcut}</span>
                  )}
                </Button>
              </div>
            );
          })}

          <div className="my-1 border-t border-border" />
          <DrawingOptionToggle
            icon={Magnet}
            label={
              magnetMode === "strong"
                ? "Magnet: strong"
                : magnetMode === "weak"
                  ? "Magnet: weak"
                  : "Magnet: off"
            }
            enabled={magnetMode !== "none"}
            onToggle={onCycleMagnet}
          />
          <DrawingOptionToggle
            icon={Repeat}
            label="Stay in drawing mode"
            enabled={stayInDrawingMode}
            onToggle={onToggleStayInDrawingMode}
          />

          {drawings.length > 0 && (
            <>
              <div className="my-1 border-t border-border" />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleClear}
                className="w-full justify-start gap-2.5 px-3 text-left text-xs font-medium text-muted-foreground hover:bg-surface-hover hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                Clear All
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
