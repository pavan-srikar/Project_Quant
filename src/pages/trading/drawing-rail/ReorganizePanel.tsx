import React from "react";
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronUp,
  GripVertical,
  RotateCcw,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { IconButton } from "@/components/ui/icon-button";
import type { DrawingTool } from "../constants.ts";
import { getDrawingToolMeta } from "../drawingToolMeta.ts";

export interface ReorganizePanelProps {
  panelRef: React.RefObject<HTMLDivElement | null>;
  dragStyle?: React.CSSProperties;
  onClose: () => void;
  onResetPosition: () => void;
  favorites: DrawingTool[];
  moveFavorite: (fromIndex: number, toIndex: number) => void;
  removeFavorite: (tool: DrawingTool) => void;
  draggedIndex: number | null;
  dropTargetIndex: number | null;
  handleDragStart: (e: React.DragEvent, index: number) => void;
  handleDragOver: (e: React.DragEvent, index: number) => void;
  handleDrop: (e: React.DragEvent, index: number) => void;
  handleDragEnd: () => void;
}

export function ReorganizePanel({
  panelRef,
  dragStyle,
  onClose,
  onResetPosition,
  favorites,
  moveFavorite,
  removeFavorite,
  draggedIndex,
  dropTargetIndex,
  handleDragStart,
  handleDragOver,
  handleDrop,
  handleDragEnd,
}: ReorganizePanelProps) {
  return (
    <div
      ref={panelRef}
      style={dragStyle}
      onDoubleClick={onClose}
      className="absolute left-2 top-1/2 z-20 flex flex-col items-center gap-1.5 rounded-lg bg-card/95 border border-border p-2 shadow-panel backdrop-blur-md min-w-[170px]"
    >
      {/* Header */}
      <div className="flex items-center justify-between w-full px-1 pb-1 border-b border-border text-xs font-semibold text-foreground">
        <span className="flex items-center gap-1 text-xs text-muted-foreground uppercase tracking-wider">
          <ArrowUpDown className="h-3 w-3 text-primary" />
          Reorganize
        </span>
        <div className="flex items-center gap-1">
          <IconButton size="sm" title="Reset position to center" onClick={onResetPosition}>
            <RotateCcw className="h-3 w-3" />
          </IconButton>
          <IconButton size="sm" active title="Done reorganizing" onClick={onClose}>
            <Check className="h-3.5 w-3.5" />
          </IconButton>
        </div>
      </div>

      {/* Favorite tools list with up/down arrows and removal */}
      <div className="flex flex-col gap-1 w-full max-h-[60vh] overflow-y-auto no-scrollbar py-0.5">
        {favorites.map((tool, index) => {
          const meta = getDrawingToolMeta(tool);
          if (!meta) return null;
          const Icon = meta.icon;

          return (
            <div
              key={tool}
              draggable
              onDragStart={(e) => handleDragStart(e, index)}
              onDragOver={(e) => handleDragOver(e, index)}
              onDrop={(e) => handleDrop(e, index)}
              onDragEnd={handleDragEnd}
              className={cn(
                "flex items-center gap-1 px-1.5 py-1 rounded-lg bg-background/80 border border-border text-xs transition-colors",
                dropTargetIndex === index && "border-primary bg-accent-soft",
                draggedIndex === index && "opacity-50",
              )}
            >
              <div className="cursor-grab text-muted-foreground hover:text-foreground">
                <GripVertical className="h-3 w-3" />
              </div>
              <Icon className="h-3.5 w-3.5 text-foreground shrink-0" />
              <span className="flex-1 text-xs truncate text-foreground font-medium">
                {meta.label}
              </span>

              <div className="flex items-center gap-0.5 shrink-0">
                <IconButton
                  size="sm"
                  title="Move up"
                  disabled={index === 0}
                  onClick={() => moveFavorite(index, index - 1)}
                >
                  <ChevronUp className="h-3 w-3" />
                </IconButton>
                <IconButton
                  size="sm"
                  title="Move down"
                  disabled={index === favorites.length - 1}
                  onClick={() => moveFavorite(index, index + 1)}
                >
                  <ChevronDown className="h-3 w-3" />
                </IconButton>
                <IconButton
                  size="sm"
                  variant="destructive"
                  title="Remove from favorites"
                  onClick={() => removeFavorite(tool)}
                >
                  <X className="h-3 w-3" />
                </IconButton>
              </div>
            </div>
          );
        })}
      </div>

      <div className="text-2xs text-muted-foreground text-center w-full pt-0.5">
        Drag or click arrows to reorder
      </div>
    </div>
  );
}
