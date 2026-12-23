import {
  Bell,
  Copy,
  Lock,
  LockOpen,
  Settings2,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { ColorPicker } from "../../../components/color-picker/ColorPicker";
import {
  DRAWING_WIDTHS,
  type DrawingLine,
  type DrawingLineStyle,
} from "../constants.ts";
import { LINE_STYLES, type DrawingToolbarProps } from "./types";
import { WidthValueBox } from "./settings/SettingControls";

function Divider() {
  return <div className="h-4 border-l border-border mx-0.5" />;
}

export function WidthButtons({ current, onPick }: { current: number; onPick: (w: number) => void }) {
  return (
    <div className="flex items-center gap-0.5">
      {DRAWING_WIDTHS.map((w) => (
        <Button
          key={w}
          type="button"
          title={`${w}px`}
          variant="ghost"
          size="sm"
          onClick={() => onPick(w)}
          className={cn(
            "px-1.5",
            current === w ? "bg-accent-soft text-accent" : "text-muted-foreground",
          )}
        >
          <span className="block w-4 rounded-full bg-current" style={{ height: w }} />
        </Button>
      ))}
    </div>
  );
}

export function LineStyleButtons({
  current,
  onPick,
}: {
  current: DrawingLineStyle;
  onPick: (s: DrawingLineStyle) => void;
}) {
  return (
    <div className="flex items-center gap-0.5">
      {LINE_STYLES.map(({ style, dash }) => (
        <Button
          key={style}
          type="button"
          title={style}
          variant="ghost"
          size="sm"
          onClick={() => onPick(style)}
          className={cn(
            "px-1",
            current === style ? "bg-accent-soft text-accent" : "text-muted-foreground",
          )}
        >
          <svg width="20" height="4" viewBox="0 0 20 4" aria-hidden="true" className="!h-1 !w-5">
            <line
              x1="1"
              y1="2"
              x2="19"
              y2="2"
              stroke="currentColor"
              strokeWidth="2"
              strokeDasharray={dash || undefined}
            />
          </svg>
        </Button>
      ))}
    </div>
  );
}

export function DrawingFloatingToolbar({
  drawing,
  onUpdate,
  onClone,
  onRemove,
  onOpenSettings,
}: DrawingToolbarProps) {
  const patch = (p: Partial<DrawingLine>) => onUpdate({ ...drawing, ...p });
  return (
    <div className="absolute top-2 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2 py-1 rounded-lg bg-card border border-border shadow-panel">
      <ColorPicker compact value={drawing.color} onChange={(color) => patch({ color })} />
      <Divider />
      {drawing.type === "rectangle" ? (
        <WidthValueBox value={drawing.width ?? 0} onChange={(width) => patch({ width })} />
      ) : (
        <WidthButtons current={drawing.width ?? 2} onPick={(width) => patch({ width })} />
      )}
      <Divider />
      <LineStyleButtons
        current={drawing.lineStyle ?? "solid"}
        onPick={(lineStyle) => patch({ lineStyle })}
      />
      <Divider />
      <IconButton
        size="sm"
        title={drawing.locked ? "Unlock" : "Lock"}
        active={drawing.locked}
        onClick={() => patch({ locked: !drawing.locked })}
      >
        {drawing.locked ? <Lock className="h-3.5 w-3.5" /> : <LockOpen className="h-3.5 w-3.5" />}
      </IconButton>
      {(drawing.type === "horizontal" || drawing.type === "trendline") && (
        <IconButton
          size="sm"
          title={drawing.alertEnabled ? "Remove price alert" : "Add price alert"}
          active={drawing.alertEnabled}
          onClick={() => patch({ alertEnabled: !drawing.alertEnabled })}
        >
          <Bell className="h-3.5 w-3.5" />
        </IconButton>
      )}
      <IconButton size="sm" title="Clone" onClick={onClone}>
        <Copy className="h-3.5 w-3.5" />
      </IconButton>
      <IconButton size="sm" title="Settings" onClick={onOpenSettings}>
        <Settings2 className="h-3.5 w-3.5" />
      </IconButton>
      <IconButton size="sm" title="Delete (Del)" onClick={onRemove}>
        <Trash2 className="h-3.5 w-3.5" />
      </IconButton>
    </div>
  );
}
