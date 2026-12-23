import React from "react";
import {
  ArrowUpDown,
  EyeOff,
  GripVertical,
  Heart,
  MousePointer2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { IconButton } from "@/components/ui/icon-button";
import type { DrawingTool } from "../constants.ts";
import { getDrawingToolMeta } from "../drawingToolMeta.ts";

export interface CompactRailProps {
  panelRef: React.RefObject<HTMLDivElement | null>;
  dragStyle?: React.CSSProperties;
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  onDoubleClick: () => void;
  onOpenReorganize: () => void;
  onHide: () => void;
  drawingTool: DrawingTool;
  onSelectTool: (t: DrawingTool) => void;
  favorites: DrawingTool[];
  draggedIndex: number | null;
  dropTargetIndex: number | null;
  handleDragStart: (e: React.DragEvent, index: number) => void;
  handleDragOver: (e: React.DragEvent, index: number) => void;
  handleDrop: (e: React.DragEvent, index: number) => void;
  handleDragEnd: () => void;
}

export function CompactRail({
  panelRef,
  dragStyle,
  onPointerDown,
  onDoubleClick,
  onOpenReorganize,
  onHide,
  drawingTool,
  onSelectTool,
  favorites,
  draggedIndex,
  dropTargetIndex,
  handleDragStart,
  handleDragOver,
  handleDrop,
  handleDragEnd,
}: CompactRailProps) {
  return (
    <div
      ref={panelRef}
      style={dragStyle}
      onDoubleClick={onDoubleClick}
      className="absolute left-2 top-1/2 z-20 flex flex-col items-center gap-1 rounded-lg bg-card/90 border border-border p-1 shadow-panel backdrop-blur-md"
    >
      {/* Top drag handle */}
      <div
        onPointerDown={onPointerDown}
        title="Drag to move • Double-click to reorganize tools"
        className="flex w-full cursor-move justify-center py-0.5 text-muted-foreground hover:text-foreground transition-colors"
      >
        <GripVertical className="h-3.5 w-3.5" />
      </div>

      {/* Default Cursor button */}
      <IconButton
        size="md"
        title="Cursor / Selection"
        active={drawingTool === "none"}
        onClick={() => onSelectTool("none")}
      >
        <MousePointer2 className="h-4 w-4" />
      </IconButton>

      {/* Separator */}
      <div className="my-0.5 w-full border-t border-border" />

      {/* Hearted (Favorite) Tools */}
      {favorites.length === 0 ? (
        <div
          title="No favorite drawing tools. Heart tools in the top Drawing Tools menu to pin them here."
          className="p-1.5 text-muted-foreground"
        >
          <Heart className="h-4 w-4 opacity-40" />
        </div>
      ) : (
        favorites.map((tool, index) => {
          const meta = getDrawingToolMeta(tool);
          if (!meta) return null;
          const Icon = meta.icon;
          const title = `${meta.label}${meta.shortcut ? ` (${meta.shortcut})` : ""}`;
          const active = drawingTool === tool;

          return (
            <div
              key={tool}
              draggable
              onDragStart={(e) => handleDragStart(e, index)}
              onDragOver={(e) => handleDragOver(e, index)}
              onDrop={(e) => handleDrop(e, index)}
              onDragEnd={handleDragEnd}
              className={cn(
                "relative rounded-lg transition-all",
                dropTargetIndex === index && "ring-1 ring-primary",
                draggedIndex === index && "opacity-40",
              )}
            >
              <IconButton
                size="md"
                title={title}
                active={active}
                onClick={() => onSelectTool(tool)}
              >
                <Icon className="h-4 w-4" />
              </IconButton>
            </div>
          );
        })
      )}

      {/* Bottom tools divider */}
      <div className="my-0.5 w-full border-t border-border" />

      {/* Reorganize toggle button */}
      <IconButton
        size="md"
        title="Reorganize favorite tools (or double-click bar)"
        onClick={onOpenReorganize}
      >
        <ArrowUpDown className="h-3.5 w-3.5" />
      </IconButton>

      {/* Hide toolbar button */}
      <IconButton size="md" title="Hide toolbar" onClick={onHide}>
        <EyeOff className="h-3.5 w-3.5" />
      </IconButton>
    </div>
  );
}
