import { RotateCcw, Sliders, X } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { IndicatorType } from "../../../lib/indicators.ts";
import type { ContextMenuState } from "./types.ts";

export interface IndicatorContextMenuProps {
  contextMenu: ContextMenuState | null;
  onClose: () => void;
  onOpenSettings: (type: IndicatorType) => void;
  onResetSettings: (type: IndicatorType) => void;
  onRemoveIndicator: (type: IndicatorType) => void;
}

const NORMAL_ITEM = "gap-2.5 px-3 py-1.5";
const DANGER_ITEM = "gap-2.5 px-3 py-1.5 text-destructive focus:bg-destructive/15 focus:text-destructive";

export function IndicatorContextMenu({
  contextMenu,
  onClose,
  onOpenSettings,
  onResetSettings,
  onRemoveIndicator,
}: IndicatorContextMenuProps) {
  if (!contextMenu) return null;

  return (
    <DropdownMenu
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden
          style={{
            position: "fixed",
            left: contextMenu.x,
            top: contextMenu.y,
            width: 1,
            height: 1,
            pointerEvents: "none",
          }}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="bottom"
        sideOffset={0}
        collisionPadding={8}
        className="min-w-[170px]"
      >
        <DropdownMenuLabel className="px-3 py-1.5 font-semibold text-muted-foreground border-b border-border mb-1">
          {contextMenu.type} Indicator
        </DropdownMenuLabel>
        <DropdownMenuItem
          className={NORMAL_ITEM}
          onSelect={() => onOpenSettings(contextMenu.type)}
        >
          <span className="flex h-3.5 w-3.5 items-center justify-center text-primary">
            <Sliders className="h-3.5 w-3.5" />
          </span>
          <span className="flex-1 truncate">Settings...</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          className={NORMAL_ITEM}
          onSelect={() => onResetSettings(contextMenu.type)}
        >
          <span className="flex h-3.5 w-3.5 items-center justify-center text-muted-foreground">
            <RotateCcw className="h-3.5 w-3.5" />
          </span>
          <span className="flex-1 truncate">Reset Settings</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className={DANGER_ITEM}
          onSelect={() => onRemoveIndicator(contextMenu.type)}
        >
          <span className="flex h-3.5 w-3.5 items-center justify-center text-destructive">
            <X className="h-3.5 w-3.5" />
          </span>
          <span className="flex-1 truncate">Remove Indicator</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
