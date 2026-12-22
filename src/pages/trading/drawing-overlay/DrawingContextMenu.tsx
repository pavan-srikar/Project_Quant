import {
  Bell,
  ChevronsDown,
  ChevronsUp,
  Copy,
  Lock,
  LockOpen,
  Settings2,
  Trash2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { DrawingContextMenuProps } from "./types";

const NORMAL_ITEM = "gap-2.5 px-3 py-1.5";
const DANGER_ITEM = "gap-2.5 px-3 py-1.5 text-destructive focus:bg-destructive/15 focus:text-destructive";

export function DrawingContextMenu({
  drawing,
  x,
  y,
  onClose,
  onSettings,
  onDuplicate,
  onReorder,
  onToggleLock,
  onToggleAlert,
  onRemove,
}: DrawingContextMenuProps) {
  const canAlert = drawing.type === "horizontal" || drawing.type === "trendline";
  // Menu dismissal (onOpenChange(false) -> onClose) replaces the old explicit close.
  const act = (fn: () => void) => () => fn();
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
            left: x,
            top: y,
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
        className="w-44"
      >
        <DropdownMenuItem className={NORMAL_ITEM} onSelect={act(onSettings)}>
          <span className="flex h-3.5 w-3.5 items-center justify-center text-muted-foreground">
            <Settings2 className="h-3.5 w-3.5" />
          </span>
          Settings
        </DropdownMenuItem>
        <DropdownMenuItem className={NORMAL_ITEM} onSelect={act(onDuplicate)}>
          <span className="flex h-3.5 w-3.5 items-center justify-center text-muted-foreground">
            <Copy className="h-3.5 w-3.5" />
          </span>
          Duplicate
        </DropdownMenuItem>
        <DropdownMenuItem className={NORMAL_ITEM} onSelect={act(() => onReorder("front"))}>
          <span className="flex h-3.5 w-3.5 items-center justify-center text-muted-foreground">
            <ChevronsUp className="h-3.5 w-3.5" />
          </span>
          Bring to front
        </DropdownMenuItem>
        <DropdownMenuItem className={NORMAL_ITEM} onSelect={act(() => onReorder("back"))}>
          <span className="flex h-3.5 w-3.5 items-center justify-center text-muted-foreground">
            <ChevronsDown className="h-3.5 w-3.5" />
          </span>
          Send to back
        </DropdownMenuItem>
        <DropdownMenuItem className={NORMAL_ITEM} onSelect={act(onToggleLock)}>
          <span className="flex h-3.5 w-3.5 items-center justify-center text-muted-foreground">
            {drawing.locked ? <LockOpen className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
          </span>
          {drawing.locked ? "Unlock" : "Lock"}
        </DropdownMenuItem>
        {canAlert && (
          <DropdownMenuItem className={NORMAL_ITEM} onSelect={act(onToggleAlert)}>
            <span className="flex h-3.5 w-3.5 items-center justify-center text-muted-foreground">
              <Bell className="h-3.5 w-3.5" />
            </span>
            {drawing.alertEnabled ? "Remove alert" : "Add alert"}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem className={DANGER_ITEM} onSelect={act(onRemove)}>
          <span className="flex h-3.5 w-3.5 items-center justify-center text-destructive">
            <Trash2 className="h-3.5 w-3.5" />
          </span>
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
