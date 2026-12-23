import { GripVertical, RotateCcw, X } from "lucide-react";
import { useState } from "react";
import { updateChartPreferences } from "../../../hooks/useChartPreferences.ts";
import { useDragOffset } from "../../../hooks/useDragOffset.ts";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  type ChartSettingsDialogProps,
  type TabId,
  TABS,
  RESET_BY_TAB,
} from "./types";
import { AppearanceTab } from "./tabs/AppearanceTab";
import { ColorsTab } from "./tabs/ColorsTab";
import { TradingTab } from "./tabs/TradingTab";
import { EventsTab } from "./tabs/EventsTab";

function TabBody({
  tab,
  props,
}: {
  tab: TabId;
  props: Pick<
    ChartSettingsDialogProps,
    "prefs" | "isDark" | "activePlugins" | "onTogglePlugin"
  > & { onClose: () => void };
}) {
  if (tab === "appearance") return <AppearanceTab prefs={props.prefs} />;
  if (tab === "colors") return <ColorsTab prefs={props.prefs} isDark={props.isDark} />;
  if (tab === "trading") return <TradingTab prefs={props.prefs} />;
  return (
    <EventsTab
      activePlugins={props.activePlugins}
      onTogglePlugin={props.onTogglePlugin}
    />
  );
}

export function ChartSettingsDialog(props: ChartSettingsDialogProps) {
  const { open, onClose } = props;
  const [tab, setTab] = useState<TabId>("appearance");
  const drag = useDragOffset();
  if (!open) return null;

  const close = () => {
    drag.reset();
    onClose();
  };
  const resetPayload = RESET_BY_TAB[tab];
  const dragStyle = drag.style.transform
    ? { ...drag.style, transform: `translate(-50%, -50%) ${drag.style.transform}` }
    : undefined;

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent
        hideClose
        className="flex h-[460px] w-[580px] max-w-[94vw] flex-col overflow-hidden rounded-lg bg-background p-0 gap-0"
        style={dragStyle}
      >
        {/* Drag handle header */}
        <div
          onPointerDown={drag.onPointerDown}
          className="flex cursor-grab select-none items-center justify-between border-b border-border bg-secondary px-4 py-3 active:cursor-grabbing"
        >
          <div className="flex items-center gap-2">
            <GripVertical className="h-4 w-4 text-muted-foreground/60" />
            <DialogTitle className="text-sm font-semibold text-foreground">
              Chart Settings
            </DialogTitle>
            <DialogDescription className="sr-only">
              Chart preferences and plugin settings
            </DialogDescription>
          </div>
          <IconButton variant="ghost" size="md" onClick={close} aria-label="Close">
            <X />
          </IconButton>
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="w-38 shrink-0 border-r border-border bg-secondary/40 p-2.5 space-y-1">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs transition-colors",
                  tab === t.id
                    ? "bg-accent-soft text-accent font-semibold"
                    : "text-muted-foreground hover:bg-surface-hover hover:text-foreground",
                )}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3.5 bg-background">
            <TabBody tab={tab} props={{ ...props, onClose: close }} />
          </div>
        </div>
        {/* Footer */}
        <div className="flex items-center justify-between border-t border-border bg-secondary px-4 py-2.5">
          {resetPayload ? (
            <Button
              variant="ghost"
              size="sm"
              className="gap-1.5 text-muted-foreground"
              onClick={() => updateChartPreferences(resetPayload)}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset to defaults
            </Button>
          ) : (
            <span />
          )}
          <Button className="px-4" onClick={close}>
            Ok
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
